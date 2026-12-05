// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Robert Owens

using System.IO;
using System.Reflection;
using System.Runtime.Loader;
using System.Windows;
using System.Windows.Threading;
using HarmonyLib;

public static class StartupHook
{
    private const string WatcherType = "QSC.QSys.Util.FileHandler.Managers.RootFileWatcher";
    private static Dispatcher? observedDispatcher;
    private static int installed;

    public static void Initialize()
    {
        // The launch script enables this hook only for the verified Designer build.
        // Avoid passing it on to .NET children such as the browser subprocess.
        Environment.SetEnvironmentVariable("DOTNET_STARTUP_HOOKS", null);
        if (!string.Equals(Path.GetFileName(Environment.ProcessPath), "Q-Sys Designer.exe",
                           StringComparison.OrdinalIgnoreCase)) return;

        try
        {
            var directory = Path.GetDirectoryName(typeof(StartupHook).Assembly.Location)!;
            AssemblyLoadContext.Default.LoadFromAssemblyPath(Path.Combine(directory, "0Harmony.dll"));
            AppDomain.CurrentDomain.AssemblyLoad += (_, args) => Patch(args.LoadedAssembly);
            foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies()) Patch(assembly);
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("[qsys-quit-guard] initialization failed: " + error);
        }
    }

    private static void Patch(Assembly assembly)
    {
        if (assembly.IsDynamic || !string.Equals(Path.GetFileName(assembly.Location),
                                                  "Q-Sys Designer.dll", StringComparison.OrdinalIgnoreCase))
            return;
        try
        {
            var type = assembly.GetType(WatcherType, throwOnError: false);
            if (type is null || Interlocked.Exchange(ref installed, 1) != 0) return;
            var harmony = new Harmony("io.github.reowens.qsys-designer-quit-guard");
            var observe = new HarmonyMethod(typeof(StartupHook), nameof(Observe));
            var guard = new HarmonyMethod(typeof(StartupHook), nameof(GuardQuit));
            foreach (var method in type.GetMethods(BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.DeclaredOnly))
            {
                if (!method.Name.StartsWith("<InitializeFileWatcher>b__", StringComparison.Ordinal) &&
                    !method.Name.StartsWith("<InitializeFolderWatcher>b__", StringComparison.Ordinal)) continue;
                var parameters = method.GetParameters();
                if (method.ReturnType != typeof(void) || parameters.Length != 2 ||
                    !typeof(FileSystemEventArgs).IsAssignableFrom(parameters[1].ParameterType)) continue;
                harmony.Patch(method, prefix: observe, finalizer: guard);
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("[qsys-quit-guard] could not guard Designer's file watcher: " + error);
        }
    }

    public static void Observe()
    {
        if (Application.Current?.Dispatcher is { } dispatcher)
            Volatile.Write(ref observedDispatcher, dispatcher);
    }

    public static Exception? GuardQuit(Exception? __exception)
    {
        if (__exception is null) return null;
        var dispatcher = Volatile.Read(ref observedDispatcher);
        if (dispatcher is null) return __exception;

        // WPF clears Application.Current in Application.DoShutdown before it
        // shuts down the dispatcher. A watcher can run in that interval.
        bool applicationExited = Application.Current is null;
        if (!applicationExited && !dispatcher.HasShutdownStarted && !dispatcher.HasShutdownFinished)
            return __exception;
        bool shutdownRace =
            (__exception is NullReferenceException && applicationExited) ||
            (__exception is TaskCanceledException &&
             __exception.StackTrace?.Contains("System.Windows.Threading.Dispatcher", StringComparison.Ordinal) == true);
        if (!shutdownRace) return __exception;
        Console.Error.WriteLine("[qsys-quit-guard] handled " + __exception.GetType().Name + " during dispatcher shutdown");
        return null;
    }
}
