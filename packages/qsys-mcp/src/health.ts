import type { EngineStatus, QrcClient, QrcComponent, QrcControl } from 'qsys-qrc';

/** Q-SYS Help, "Status Combiner": the numeric value behind a Status control. */
const STATES = ['OK', 'Compromised', 'Fault', 'Not Present', 'Missing', 'Initializing'];
/** Worst first. A value the help does not list sorts after the known failures. */
const SEVERITY = ['Fault', 'Missing', 'Compromised', 'Unknown', 'Not Present', 'Initializing'];

/** How many components to read at once. */
const BATCH = 8;

type TypedControl = QrcControl & { Type?: string };

export interface Problem {
  component: string;
  type: string;
  control: string;
  state: string;
  /** The Core's own text, which usually carries the reason. */
  message?: string;
}

export interface HealthReport {
  engine: Pick<EngineStatus, 'DesignName' | 'State' | 'Status'>;
  problems: Problem[];
  coverage: { components_read: number; components_with_status: number; status_controls: number };
  not_read?: Array<{ component: string; error: string }>;
  note: string;
}

/** Read every Status control QRC can see. Reads only. */
export async function readHealth(client: QrcClient, wanted: (c: QrcComponent) => boolean = () => true): Promise<HealthReport> {
  const { DesignName, State, Status } = await client.statusGet();
  const components = (await client.getComponents()).filter(wanted);

  const problems: Problem[] = [];
  const notRead: Array<{ component: string; error: string }> = [];
  let withStatus = 0;
  let statusControls = 0;
  for (let i = 0; i < components.length; i += BATCH) {
    await Promise.all(
      components.slice(i, i + BATCH).map(async (component) => {
        let controls: TypedControl[];
        try {
          controls = (await client.getComponentControls(component.Name)).Controls;
        } catch (e) {
          // One component's error is part of the report. A lost connection is not.
          if (!client.isConnected()) throw e;
          notRead.push({ component: component.Name, error: (e as Error).message });
          return;
        }
        const statuses = controls.filter((c) => c.Type === 'Status');
        if (statuses.length) withStatus++;
        statusControls += statuses.length;
        for (const c of statuses) {
          const state = STATES[Number(c.Value)] ?? 'Unknown';
          if (state === 'OK') continue;
          problems.push({
            component: component.Name,
            type: component.Type,
            control: c.Name,
            state,
            ...(c.String ? { message: c.String } : {}),
          });
        }
      }),
    );
  }
  problems.sort((a, b) => SEVERITY.indexOf(a.state) - SEVERITY.indexOf(b.state) || a.component.localeCompare(b.component));

  return {
    engine: { DesignName, State, Status },
    problems,
    coverage: { components_read: components.length - notRead.length, components_with_status: withStatus, status_controls: statusControls },
    ...(notRead.length ? { not_read: notRead } : {}),
    note:
      (withStatus ? '' : 'No component that was read has a status control, so only the engine status says anything here. ') +
      'Components are visible only with Script Access set to External or All, so an empty problem list is not an all-clear for the system.',
  };
}
