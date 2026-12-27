import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWhen } from '../meetings.mjs';

// Fixed local "now": Wednesday, 2026-10-14 10:00.
const NOW = new Date(2026, 9, 14, 10, 0, 0, 0);

test('parseWhen: ISO dates with space or T', () => {
  assert.equal(parseWhen('2026-10-15 09:00', NOW), '2026-10-15T09:00');
  assert.equal(parseWhen('2026-10-15T9:30', NOW), '2026-10-15T09:30');
  assert.equal(parseWhen('2026-10-15 9pm', NOW), '2026-10-15T21:00');
});

test('parseWhen: today, tomorrow, and weekday names', () => {
  assert.equal(parseWhen('today 15:00', NOW), '2026-10-14T15:00');
  assert.equal(parseWhen('15:00', NOW), '2026-10-14T15:00');
  assert.equal(parseWhen('tomorrow 9am', NOW), '2026-10-15T09:00');
  assert.equal(parseWhen('tomorrow 14:30', NOW), '2026-10-15T14:30');
  assert.equal(parseWhen('wed 15:00', NOW), '2026-10-14T15:00');
  assert.equal(parseWhen('wed 09:00', NOW), '2026-10-21T09:00');
  assert.equal(parseWhen('mon 9:00', NOW), '2026-10-19T09:00');
  assert.equal(parseWhen('friday 14:30', NOW), '2026-10-16T14:30');
});

test('parseWhen: am/pm including 12am and 12pm, and 24-hour edges', () => {
  assert.equal(parseWhen('2026-10-15 12am', NOW), '2026-10-15T00:00');
  assert.equal(parseWhen('2026-10-15 12:30am', NOW), '2026-10-15T00:30');
  assert.equal(parseWhen('2026-10-15 12pm', NOW), '2026-10-15T12:00');
  assert.equal(parseWhen('2026-10-15 12:30pm', NOW), '2026-10-15T12:30');
  assert.equal(parseWhen('2026-10-15 1am', NOW), '2026-10-15T01:00');
  assert.equal(parseWhen('2026-10-15 11pm', NOW), '2026-10-15T23:00');
  assert.equal(parseWhen('2026-10-15 0:00', NOW), '2026-10-15T00:00');
  assert.equal(parseWhen('2026-10-15 23:59', NOW), '2026-10-15T23:59');
});

test('parseWhen: leap day and valid target month days when today is the 31st', () => {
  const jan31 = new Date(2026, 0, 31, 10, 0, 0, 0);
  assert.equal(parseWhen('2028-02-29 9:00', NOW), '2028-02-29T09:00');
  assert.equal(parseWhen('2026-02-15 9:00', jan31), '2026-02-15T09:00');
  assert.equal(parseWhen('2026-04-30 14:00', jan31), '2026-04-30T14:00');
  assert.equal(parseWhen('2028-02-29 9:00', jan31), '2028-02-29T09:00');
});

test('parseWhen: rejects impossible dates instead of rolling over', () => {
  for (const bad of [
    '2026-02-30 9:00',
    '2026-02-29 9:00',
    '2026-04-31 9:00',
    '2026-13-01 9:00',
    '2026-00-10 9:00',
    '2026-05-00 9:00',
  ]) {
    assert.throws(() => parseWhen(bad, NOW), /bad date/, bad);
  }
});

test('parseWhen: rejects invalid 12-hour and 24-hour times', () => {
  for (const bad of [
    '2026-10-15 13pm',
    '2026-10-15 13am',
    '2026-10-15 0am',
    '2026-10-15 0pm',
    'today 13pm',
    'tomorrow 0am',
    'tomorrow 0pm',
    '2026-10-15 24:00',
    '2026-10-15 9:60',
  ]) {
    assert.throws(() => parseWhen(bad, NOW), /bad time/, bad);
  }
});
