import assert from 'node:assert/strict';
import type { QrcControl } from 'qsys-qrc';
import { verifiedWrite } from '../src/verified-write.js';

/** The paths a well-behaved mock Core never takes. */
const gain = (v: number): QrcControl[] => [{ Name: 'gain', Value: v, String: `${v}dB` }];

async function main(): Promise<void> {
  // Written, but the readback failed: that is a sent write, never an error.
  let reads = 0;
  const [lost] = await verifiedWrite(
    [{ name: 'gain', value: -5 }],
    async () => { if (reads++ === 0) return gain(0); throw new Error('timed out'); },
    async () => true,
  );
  assert.equal(lost.after, undefined);
  assert.match(lost.note!, /write was sent.*timed out/);

  // Failed first read: the write must not happen.
  let wrote = false;
  await assert.rejects(
    verifiedWrite([{ name: 'gain', value: -5 }], async () => { throw new Error('no such control'); }, async () => { wrote = true; }),
    /Nothing was written: no such control/,
  );
  assert.equal(wrote, false);

  // A failed write keeps its own error (it may or may not have been applied).
  await assert.rejects(
    verifiedWrite([{ name: 'gain', value: -5 }], async () => gain(0), async () => { throw new Error('delivery indeterminate'); }),
    /^Error: delivery indeterminate$/,
  );

  // No false alarms: 32-bit rounding, and "-20dB" text answered by a number.
  const noteFor = async (value: number | string | boolean, back: QrcControl) =>
    (await verifiedWrite([{ name: back.Name, value }], async () => [back], async () => true))[0].note;
  assert.equal(await noteFor(-24.6667, { Name: 'g', Value: -24.66661071 }), undefined);
  assert.equal(await noteFor('-20dB', { Name: 'g', Value: -20, String: '-20.0dB' }), undefined);
  assert.equal(await noteFor(false, { Name: 'm', Value: 0 }), undefined);
  assert.equal(await noteFor('true', { Name: 'm', Value: 1, String: 'muted' }), undefined);
  assert.equal(await noteFor('muted', { Name: 'm', Value: 1, String: 'muted' }), undefined);
  // Text a number can't settle is reported as unconfirmed, not as wrong.
  assert.match((await noteFor('999dB', { Name: 'g', Value: 20, String: '20.0dB' }))!, /Could not confirm "999dB".*"20\.0dB"/);
  assert.match((await noteFor('nonsense', { Name: 'm', Value: 0, String: 'unmuted' }))!, /Could not confirm/);
  assert.match((await noteFor(4352, { Name: 'port', Value: 4350, String: '4350' }))!, /not the requested 4352/);
  // Text controls read back as Value 0 plus the text (Designer 10.5.1, Component.Get).
  const text = (String: string): QrcControl => ({ Name: 'label', Value: 0, String });
  assert.equal(await noteFor('Room B', text('Room B')), undefined);
  assert.equal(await noteFor(5, text('5')), undefined);
  assert.match((await noteFor('Room B', text('Room A')))!, /now reads "Room A"/);
  // ...and real mismatches are reported.
  assert.match((await noteFor(true, { Name: 'trigger', Value: 0, String: 'false' }))!, /do not send it again/);
  assert.match((await noteFor('Room B', { Name: 'label', Value: 'Room A' }))!, /Reads back as "Room A"/);

  console.log('PASS: verified write (readback failure, refused write, indeterminate write, tolerance)');
}

main().catch((e) => {
  console.error('FAIL:', e);
  process.exit(1);
});
