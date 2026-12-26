import type { ControlValue, QrcControl } from 'qsys-qrc';

export interface WriteRequest {
  name: string;
  value: ControlValue;
  ramp?: number;
}

export interface Reading {
  /** For a Text control, Component.Get sends 0 here and the text in String. */
  Value?: ControlValue;
  String?: string;
}

export interface WriteReport {
  name: string;
  requested: ControlValue;
  before?: Reading;
  /** Missing when the readback failed; `note` then says so. */
  after?: Reading;
  note?: string;
}

/**
 * Read, write, read back.
 *
 * The Core's own reply is not enough to tell whether a write worked: Component.Set
 * answers with a *successful* `{ UnknownControls: [...] }` after applying the rest
 * of the batch, and an out-of-range value is clamped without a word. Reading first
 * turns an unknown name into an error before anything has changed, and leaves the
 * caller with the old values if it wants to undo.
 */
export async function verifiedWrite(
  requests: WriteRequest[],
  read: (names: string[]) => Promise<QrcControl[]>,
  write: () => Promise<unknown>,
): Promise<WriteReport[]> {
  const names = [...new Set(requests.map((r) => r.name))];
  let before: QrcControl[];
  try {
    before = await read(names);
  } catch (e) {
    throw new Error(`Nothing was written: ${(e as Error).message}`);
  }

  await write();

  // The write went through. A failed readback must not be reported as a failed
  // write, or the caller may send it again.
  let after: QrcControl[] = [];
  let readbackError: string | undefined;
  try {
    after = await read(names);
  } catch (e) {
    readbackError = (e as Error).message;
  }

  return requests.map((req) => {
    const was = find(before, req.name);
    const now = find(after, req.name);
    const note = now
      ? describe(req, now)
      : `The write was sent, but reading it back failed (${readbackError ?? 'control missing from the reply'}). Read the control before writing again.`;
    return {
      name: req.name,
      requested: req.value,
      ...(was ? { before: reading(was) } : {}),
      ...(now ? { after: reading(now) } : {}),
      ...(note ? { note } : {}),
    };
  });
}

function find(controls: QrcControl[], name: string): QrcControl | undefined {
  return controls.find((c) => c.Name === name);
}

export function reading(c: QrcControl): Reading {
  return { ...(c.Value !== undefined ? { Value: c.Value } : {}), ...(c.String !== undefined ? { String: c.String } : {}) };
}

function describe(req: WriteRequest, now: QrcControl): string | undefined {
  if (req.ramp) {
    return `Ramping over ${req.ramp} s: "after" is the value at the start of the ramp. Read it again once the ramp ends.`;
  }
  const result = compare(req.value, now);
  if (result === 'same') return undefined;
  const actual = `"${now.String ?? now.Value}"`;
  if (result === 'unclear') return `Could not confirm "${req.value}": the control now reads ${actual}.`;
  return (
    `Reads back as ${actual}, not the requested ${req.value}. ` +
    'The value may be out of range, or something in the design may be driving the control. ' +
    'A trigger or momentary button reads back as released after it has fired: do not send it again because of this note.'
  );
}

/** `unclear` is for text sent to a non-text control, where units ("10ms") make a firm answer impossible. */
function compare(requested: ControlValue, now: QrcControl): 'same' | 'different' | 'unclear' {
  const actual: ControlValue | undefined = now.Value;
  if (now.String === String(requested)) return 'same';
  if (actual === undefined || typeof actual === 'string') return actual === requested ? 'same' : 'different';
  if (typeof requested === 'boolean') return Boolean(actual) === requested ? 'same' : 'different'; // Component.Get sends 0/1
  if (typeof requested === 'number') return close(requested, Number(actual)) ? 'same' : 'different';
  const text = requested.trim().toLowerCase();
  if (text === 'true' || text === 'false') return Boolean(actual) === (text === 'true') ? 'same' : 'different';
  return close(Number.parseFloat(text), Number(actual)) ? 'same' : 'unclear';
}

/** The engine stores 32-bit floats: allow their rounding, but not a different integer. */
function close(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-3 + 1e-6 * Math.abs(a);
}
