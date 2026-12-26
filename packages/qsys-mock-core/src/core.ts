/**
 * MockCore — the metadata-aware QRC engine. Loads a Design and answers the QRC
 * control-plane method set (status, controls, components, change groups, snapshots)
 * exactly like a real Core / Designer Emulate session, clamping/coercing sets to
 * each control's type+range and replying through design.ts's `render()` so the
 * {Value, String, Position} triple never drifts between paths.
 *
 * Deliberately minimal vs. a full emulator: sets apply immediately (no ramp
 * interpolation) and meters are static (no tick loop) — that fidelity lives in the
 * fuller (private) emulator. Pure logic, no transport: `handleRequest` takes
 * reply/error callbacks so the socket layer (server.ts) lives elsewhere.
 */
import type { EngineStatus, QrcControl, ControlValue } from 'qsys-qrc';
import {
  type Design, type ControlDef, type ComponentDef,
  render, coerce, defaultValue, rangeOf, WIRE_TYPE,
} from './design.js';

export interface CoreOptions {
  /** Value of EngineStatus.IsEmulator (drives the MCP "live Core" warning). Default true. */
  isEmulator?: boolean;
}

export interface QrcRequest {
  method: string;
  params?: any;
  id?: number | string;
}

export type Reply = (result: unknown) => void;
export type ErrorReply = (code: number, message: string) => void;

interface ChangeGroup {
  controls: Set<string>;
  componentControls: Array<{ component: string; control: string }>;
  lastSent: Map<string, ControlValue>;
}

const ERR_INVALID_PARAMS = -32602;
const ERR_METHOD_NOT_FOUND = -32601;
// QRC_Commands.htm "Error Code Reference"; messages as Designer 10.5.1 sends them.
const ERR_CHANGE_GROUPS_EXHAUSTED = 5;
const ERR_UNKNOWN_COMPONENT = 7;
const ERR_UNKNOWN_CONTROL = 8;

export class MockCore {
  private readonly status: EngineStatus;

  /** Named-control name → def, and current value. */
  private readonly namedDef = new Map<string, ControlDef>();
  private readonly namedVal = new Map<string, ControlValue>();
  /** Component name → (def, and control name → def / value). */
  private readonly compDef = new Map<string, ComponentDef>();
  private readonly compCtrlDef = new Map<string, Map<string, ControlDef>>();
  private readonly compVal = new Map<string, Map<string, ControlValue>>();

  private readonly changeGroups = new Map<string, ChangeGroup>();
  /** bank → number → controlKey → value. controlKey: named name or "Component/control". */
  private readonly snapshots = new Map<string, Map<string, Map<string, ControlValue>>>();

  private logons = 0;
  private snapLoadParams: unknown = null;
  private snapSaveParams: unknown = null;
  /** Last Mixer.Set* call — recorded (not applied): wire-proof only, no grid fidelity here. */
  private mixerCall: { method: string; params: unknown } | null = null;
  /** Last LoopPlayer.* call — recorded (not applied): wire-proof only, no transport state here. */
  private loopPlayerCall: { method: string; params: unknown } | null = null;

  constructor(private readonly design: Design, opts: CoreOptions = {}) {
    this.status = {
      Platform: design.design.platform,
      State: 'Active',
      DesignName: design.design.name,
      DesignCode: design.design.code,
      IsRedundant: false,
      IsEmulator: opts.isEmulator ?? true,
      Status: { Code: 0, String: 'OK' },
    };

    for (const def of design.namedControls) {
      this.namedDef.set(def.name, def);
      this.namedVal.set(def.name, defaultValue(def));
    }
    for (const comp of design.components) {
      this.compDef.set(comp.name, comp);
      const defs = new Map<string, ControlDef>();
      const vals = new Map<string, ControlValue>();
      for (const c of comp.controls) {
        defs.set(c.name, c);
        vals.set(c.name, defaultValue(c));
      }
      this.compCtrlDef.set(comp.name, defs);
      this.compVal.set(comp.name, vals);
    }
    for (const [bank, slots] of Object.entries(design.snapshots ?? {})) {
      const b = new Map<string, Map<string, ControlValue>>();
      for (const [num, values] of Object.entries(slots)) {
        b.set(num, new Map(Object.entries(values)));
      }
      this.snapshots.set(bank, b);
    }
  }

  /** EngineStatus payload — server sends this on connect and as the StatusGet reply. */
  engineStatus(): EngineStatus {
    return { ...this.status };
  }

  logonCount(): number {
    return this.logons;
  }
  lastSnapshotLoad(): unknown {
    return this.snapLoadParams;
  }
  lastSnapshotSave(): unknown {
    return this.snapSaveParams;
  }
  /** The last Mixer.Set* call this core acked ({ method, params }), or null if none. */
  lastMixerCall(): { method: string; params: unknown } | null {
    return this.mixerCall;
  }
  /** The last LoopPlayer.* call this core acked ({ method, params }), or null if none. */
  lastLoopPlayerCall(): { method: string; params: unknown } | null {
    return this.loopPlayerCall;
  }
  /** Simulate a Core restart losing its change groups. */
  resetChangeGroups(): void {
    this.changeGroups.clear();
  }

  /**
   * Poll a change group by id, returning the delta since its last poll (or undefined
   * if the group doesn't exist). Public so the server's AutoPoll loop can push the
   * same deltas as unsolicited notifications. Advances the group's lastSent.
   */
  pollGroup(id: string): { Id: string; Changes: QrcControl[] } | undefined {
    const g = this.changeGroups.get(id);
    if (!g) return undefined;
    return { Id: id, Changes: this.pollChanges(g) };
  }

  handleRequest(msg: QrcRequest, reply: Reply, error: ErrorReply): void {
    switch (msg.method) {
      case 'NoOp':
        return;
      case 'Logon':
        this.logons++;
        return reply({});
      case 'StatusGet':
        return reply(this.engineStatus());

      case 'Component.GetComponents':
        return reply(this.design.components.map((c) => ({
          ID: c.name, Name: c.name, Type: c.type, Properties: [],
        })));

      case 'Component.GetControls': {
        const name = msg.params?.Name;
        const defs = this.compCtrlDef.get(name);
        const vals = this.compVal.get(name);
        if (!defs || !vals) return error(ERR_UNKNOWN_COMPONENT, `Component '${name}' does not exist`);
        return reply({
          Name: name,
          Controls: [...defs.values()].map((d) => {
            const [min, max] = rangeOf(d);
            return { ...render(d, vals.get(d.name)!), Type: WIRE_TYPE[d.type], ValueMin: min, ValueMax: max };
          }),
        });
      }

      case 'Component.Get': {
        const name = msg.params?.Name;
        const defs = this.compCtrlDef.get(name);
        const vals = this.compVal.get(name);
        if (!defs || !vals) return error(ERR_UNKNOWN_COMPONENT, `Component '${name}' does not exist`);
        const requested: string[] = (msg.params?.Controls ?? []).map((c: any) => c.Name);
        const missing = requested.find((n) => !defs.has(n));
        if (missing !== undefined) return error(ERR_UNKNOWN_CONTROL, `control '${missing}' does not exist`);
        return reply({ Name: name, Controls: requested.map((n) => render(defs.get(n)!, vals.get(n)!)) });
      }

      case 'Component.Set': {
        const name = msg.params?.Name;
        const defs = this.compCtrlDef.get(name);
        const vals = this.compVal.get(name);
        if (!defs || !vals) return error(ERR_UNKNOWN_COMPONENT, `Component '${name}' does not exist`);
        // Unknown names don't fail the call: the rest is applied and they are listed.
        const unknown: string[] = [];
        for (const c of msg.params?.Controls ?? []) {
          const d = defs.get(c.Name);
          if (d) vals.set(d.name, coerce(d, c.Value));
          else unknown.push(c.Name);
        }
        return reply(unknown.length ? { UnknownControls: unknown } : true);
      }

      case 'Control.Get': {
        const names: string[] = msg.params ?? [];
        const missing = names.find((n) => !this.namedDef.has(n));
        if (missing !== undefined) return error(ERR_UNKNOWN_CONTROL, `control '${missing}' does not exist`);
        return reply(names.map((n) => render(this.namedDef.get(n)!, this.namedVal.get(n)!)));
      }

      case 'Control.Set': {
        const name = msg.params?.Name;
        const d = this.namedDef.get(name);
        if (!d) return error(ERR_UNKNOWN_CONTROL, `control '${name}' does not exist`);
        this.namedVal.set(name, coerce(d, msg.params?.Value));
        return reply(true);
      }

      case 'ChangeGroup.AddControl': {
        const g = this.group(msg.params.Id);
        if (!g) return error(ERR_CHANGE_GROUPS_EXHAUSTED, 'Change groups exhausted');
        const unknown: string[] = [];
        for (const c of msg.params.Controls ?? []) {
          if (this.namedDef.has(c)) g.controls.add(c);
          else unknown.push(c);
        }
        return reply(unknown.length ? { UnknownControls: unknown } : true);
      }
      case 'ChangeGroup.AddComponentControl': {
        const component = msg.params.Component?.Name;
        const defs = this.compCtrlDef.get(component);
        if (!defs) return error(ERR_UNKNOWN_COMPONENT, `Component '${component}' does not exist`);
        const g = this.group(msg.params.Id);
        if (!g) return error(ERR_CHANGE_GROUPS_EXHAUSTED, 'Change groups exhausted');
        const unknown: string[] = [];
        for (const c of msg.params.Component?.Controls ?? []) {
          if (defs.has(c.Name)) g.componentControls.push({ component, control: c.Name });
          else unknown.push(c.Name);
        }
        return reply(unknown.length ? { UnknownControls: unknown } : true);
      }
      case 'ChangeGroup.Remove': {
        const g = this.changeGroups.get(msg.params.Id);
        if (!g) return error(ERR_INVALID_PARAMS, `Unknown change group: ${msg.params.Id}`);
        // ChangeGroup.Remove "returns a list of unknown controls after processing"
        // (QRC_Commands.htm) — the requested names the Core doesn't recognize as Named
        // Controls. Known names are dropped from the group; unknown ones are reported.
        const unknown: string[] = [];
        for (const c of msg.params.Controls ?? []) {
          if (this.namedDef.has(c)) {
            g.controls.delete(c);
            g.lastSent.delete(c);
          } else {
            unknown.push(c);
          }
        }
        return reply(unknown);
      }
      case 'ChangeGroup.Clear': {
        const g = this.changeGroups.get(msg.params.Id);
        if (!g) return error(ERR_INVALID_PARAMS, `Unknown change group: ${msg.params.Id}`);
        g.controls.clear();
        g.componentControls = [];
        g.lastSent.clear();
        return reply(null);
      }
      case 'ChangeGroup.Invalidate': {
        const g = this.changeGroups.get(msg.params.Id);
        if (!g) return error(ERR_INVALID_PARAMS, `Unknown change group: ${msg.params.Id}`);
        g.lastSent.clear(); // force the next poll to resend everything
        return reply(null);
      }
      case 'ChangeGroup.Destroy':
        this.changeGroups.delete(msg.params.Id);
        return reply(null);
      case 'ChangeGroup.Poll': {
        const res = this.pollGroup(msg.params.Id);
        if (!res) return error(ERR_INVALID_PARAMS, `Unknown change group: ${msg.params.Id}`);
        return reply(res);
      }

      case 'Snapshot.Load':
        this.snapLoadParams = msg.params;
        this.loadSnapshot(msg.params?.Name, String(msg.params?.Bank));
        return reply(null);
      case 'Snapshot.Save':
        this.snapSaveParams = msg.params;
        this.saveSnapshot(msg.params?.Name, String(msg.params?.Bank));
        return reply(null);

      // Mixer.Set* — deliberately thin: record the wire call + ack, no crosspoint-grid
      // state, no selector expansion, no readback. The mock only proves the wire mapping.
      case 'Mixer.SetCrossPointGain':
      case 'Mixer.SetCrossPointDelay':
      case 'Mixer.SetCrossPointMute':
      case 'Mixer.SetCrossPointSolo':
      case 'Mixer.SetInputGain':
      case 'Mixer.SetInputMute':
      case 'Mixer.SetInputSolo':
      case 'Mixer.SetOutputGain':
      case 'Mixer.SetOutputMute':
      case 'Mixer.SetCueGain':
      case 'Mixer.SetCueMute':
      case 'Mixer.SetInputCueEnable':
      case 'Mixer.SetInputCueAfl':
        this.mixerCall = { method: msg.method, params: msg.params };
        return reply(null);

      // LoopPlayer.* — same posture as Mixer: record the wire call + ack, no transport state,
      // no output-control fidelity, no readback. The mock only proves the wire mapping.
      case 'LoopPlayer.Start':
      case 'LoopPlayer.Stop':
      case 'LoopPlayer.Cancel':
        this.loopPlayerCall = { method: msg.method, params: msg.params };
        return reply(null);

      default:
        return error(ERR_METHOD_NOT_FOUND, `Method not found: ${msg.method}`);
    }
  }

  // ---- internals ----

  /** Get or create a group; undefined past the limit of four (a real Core counts per connection, this mock overall). */
  private group(id: string): ChangeGroup | undefined {
    let g = this.changeGroups.get(id);
    if (!g) {
      if (this.changeGroups.size >= 4) return undefined;
      g = { controls: new Set(), componentControls: [], lastSent: new Map() };
      this.changeGroups.set(id, g);
    }
    return g;
  }

  /** Controls whose value changed since the group's last poll, rendered for the wire. */
  private pollChanges(g: ChangeGroup): QrcControl[] {
    const out: QrcControl[] = [];
    for (const n of g.controls) {
      const d = this.namedDef.get(n);
      const v = this.namedVal.get(n) ?? 0;
      if (g.lastSent.get(n) !== v) {
        out.push(d ? render(d, v) : { Name: n, Value: v, String: String(v), Position: 0 });
        g.lastSent.set(n, v);
      }
    }
    for (const { component, control } of g.componentControls) {
      const key = `${component}/${control}`;
      const d = this.compCtrlDef.get(component)?.get(control);
      const v = this.compVal.get(component)?.get(control) ?? 0;
      if (g.lastSent.get(key) !== v) {
        const change = d ? render(d, v) : { Name: control, Value: v, String: String(v), Position: 0 };
        out.push(Object.assign(change, { Component: component })); // sent for component controls only
        g.lastSent.set(key, v);
      }
    }
    return out;
  }

  private saveSnapshot(bank: string, num: string): void {
    if (!bank) return;
    const snap = new Map<string, ControlValue>();
    for (const [n, v] of this.namedVal) snap.set(n, v);
    for (const [comp, vals] of this.compVal) {
      for (const [c, v] of vals) snap.set(`${comp}/${c}`, v);
    }
    let b = this.snapshots.get(bank);
    if (!b) {
      b = new Map();
      this.snapshots.set(bank, b);
    }
    b.set(num, snap);
  }

  private loadSnapshot(bank: string, num: string): void {
    const snap = this.snapshots.get(bank)?.get(num);
    if (!snap) return;
    for (const [key, value] of snap) {
      const slash = key.indexOf('/');
      if (slash === -1) {
        const d = this.namedDef.get(key);
        if (d) this.namedVal.set(key, coerce(d, value));
      } else {
        const comp = key.slice(0, slash);
        const ctrl = key.slice(slash + 1);
        const d = this.compCtrlDef.get(comp)?.get(ctrl);
        const vals = this.compVal.get(comp);
        if (d && vals) vals.set(ctrl, coerce(d, value));
      }
    }
  }
}
