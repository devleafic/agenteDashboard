import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import useFolioClose from './useFolioClose';

function setup({ actionClose = 'end', connected = true, only = false, legacy = false } = {}) {
  const row = { folio: { _id: 'A' } };
  const other = { folio: { _id: 'B' } };
  const list = { current: only ? [row] : [row, other] };
  const user = { _id: 'agent', service: { id: 'service' } };
  let reply;
  const stats = [];
  const remove = jest.fn();
  const onSuccess = jest.fn();
  const onFailure = jest.fn();
  const connection = {
    connected,
    timeout: legacy ? undefined : jest.fn().mockReturnThis(),
    emit: jest.fn((name, data, cb) => {
      if (name === 'closeFolio') reply = cb;
      if (name === 'stats:event') stats.push({ data, removed: !screen.queryByText('A') });
    }),
  };
  function Inbox() {
    const [, refresh] = useState(0);
    const submit = useFolioClose(list, user, remove, refresh);
    const click = () => submit({ connection, row, started: performance.now(), onSuccess, onFailure,
      request: { folio: 'A', actionClose, token: 'session', classification: 'kind' } });
    return <>
      {list.current.map(item => <span key={item.folio._id}>{item.folio._id}</span>)}
      {list.current.includes(row) && <button onClick={click}>Cerrar</button>}
    </>;
  }
  const view = render(<Inbox />);
  fireEvent.click(screen.getByText('Cerrar'));
  return { list, connection, stats, onSuccess, onFailure, remove, ...view,
    ack: (...args) => act(() => { reply(...args); }) };
}

const compact = {
  success: true, folioId: 'A', closeAck: 'compact-v1',
  timing: { authMs: 3, serverMs: 78, storageMs: 70, postCloseMs: 5, channelSource: 'service', private: 'secret' },
};
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });

test('mide de clic a confirmación y al commit del último folio sin duplicar eventos', () => {
  jest.useFakeTimers();
  const time = jest.spyOn(performance, 'now').mockReturnValue(100);
  const inbox = setup({ only: true });
  fireEvent.click(screen.getByText('Cerrar'));
  expect(inbox.connection.emit).toHaveBeenCalledTimes(1);
  expect(inbox.connection.emit.mock.calls[0][1]).toMatchObject({ closeAck: 'compact-v1', classification: 'kind' });
  expect(inbox.stats).toHaveLength(0);
  expect(screen.getByText('A')).toBeTruthy();
  time.mockReturnValue(229);
  inbox.ack(null, compact);
  inbox.ack(null, compact);
  act(() => { jest.advanceTimersByTime(500); });
  expect(inbox.remove).toHaveBeenCalledTimes(1);
  expect(inbox.onSuccess).toHaveBeenCalledTimes(1);
  expect(inbox.stats).toHaveLength(1);
  expect(inbox.stats[0].removed).toBe(true);
  expect(inbox.stats[0].data).toMatchObject({ agentId: 'agent', serviceId: 'service', folioId: 'A', type: 'folio:finalize' });
  expect(inbox.stats[0].data.meta.closeTiming).toEqual({
    ack: 'compact-v1', clickToSendMs: 0, clickToAckMs: 129, clickToRemovedMs: 129, ackToRemovedMs: 0,
    authMs: 3, serverMs: 78, storageMs: 70, postCloseMs: 5, channelSource: 'service',
  });
});

test('Centralita anterior devuelve folio y servicio sin contaminar las métricas', () => {
  const inbox = setup();
  inbox.ack(null, { success: true, folio: { _id: 'A', message: ['private'] }, service: { private: true } });
  expect(inbox.stats[0].data.meta.closeTiming.ack).toBe('legacy');
  expect(JSON.stringify(inbox.stats)).not.toContain('private');
  expect(screen.getByText('B')).toBeTruthy();
  expect(screen.queryByText('A')).toBeNull();
});

test.each([
  [null, { success: false, message: 'Cambió la asignación' }],
  [new Error('timeout'), undefined],
  [null, { ...compact, folioId: 'other' }],
  [null, { success: true }],
  [null, { success: true, folio: { _id: 'other' } }],
  [null, undefined],
])('conserva el folio si no hay confirmación válida y permite corregir el error %#', (err, response) => {
  const inbox = setup();
  inbox.ack(err, response);
  expect(inbox.onFailure).toHaveBeenCalledTimes(1);
  expect(inbox.onSuccess).not.toHaveBeenCalled();
  expect(inbox.stats).toHaveLength(0);
  expect(inbox.remove).not.toHaveBeenCalled();
  expect(inbox.connection.emit).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('Cerrar'));
  expect(inbox.connection.emit).toHaveBeenCalledTimes(2);
});

test('sin conexión no encola un cierre para reenviarlo en la reconexión', () => {
  const inbox = setup({ connected: false });
  expect(inbox.onFailure).toHaveBeenCalledTimes(1);
  expect(inbox.connection.emit).not.toHaveBeenCalled();
  expect(inbox.list.current).toHaveLength(2);
});

test('una respuesta tardía no retira la última fila ni una reasignación del mismo folio', () => {
  const inbox = setup();
  const replacement = { folio: { _id: 'A' } };
  inbox.list.current.splice(0, 1, replacement);
  inbox.ack(null, compact);
  expect(inbox.list.current).toHaveLength(2);
  expect(inbox.list.current[0]).toBe(replacement);
  expect(inbox.remove).not.toHaveBeenCalled();
  expect(inbox.stats[0].data.meta.closeTiming.clickToRemovedMs).toBeUndefined();
});

test('Guardar conserva el protocolo y registra una sola vez folio:save', () => {
  const inbox = setup({ actionClose: 'save' });
  expect(inbox.connection.timeout).toHaveBeenCalledWith(90000);
  expect(inbox.connection.emit.mock.calls[0][1]).not.toHaveProperty('closeAck');
  inbox.ack(null, { success: true, folio: { _id: 'A' } });
  expect(inbox.stats).toHaveLength(1);
  expect(inbox.stats[0].data.type).toBe('folio:save');
  expect(inbox.stats[0].data).not.toHaveProperty('meta');
  expect(screen.queryByText('A')).toBeNull();
});

test.each([[new Error('timeout'), undefined], [null, { success: true }], [null, { success: true, folio: { _id: 'B' } }],
  [null, { success: true, ignored: true, folio: { _id: 'A' } }]])('Guardar no repite ni crea recordatorio sin acuse del folio %#', (err, result) => {
  const inbox = setup({ actionClose: 'save' });
  inbox.ack(err, result);
  inbox.ack(null, { success: true, folio: { _id: 'A' } });
  expect(inbox.onFailure).toHaveBeenCalledWith(expect.stringContaining('guardado'));
  expect(inbox.connection.emit).toHaveBeenCalledTimes(1);
  expect(inbox.list.current).toHaveLength(2);
  expect(inbox.onSuccess).not.toHaveBeenCalled();
});

test('Guardar libera la espera incluso con un socket anterior sin timeout', () => {
  jest.useFakeTimers();
  const inbox = setup({ actionClose: 'save', legacy: true });
  act(() => { jest.advanceTimersByTime(90000); });
  inbox.ack({ success: true, folio: { _id: 'A' } });
  expect(inbox.onFailure).toHaveBeenCalledTimes(1);
  expect(inbox.onSuccess).not.toHaveBeenCalled();
  expect(inbox.list.current).toHaveLength(2);
  fireEvent.click(screen.getByText('Cerrar'));
  inbox.ack({ success: true, folio: { _id: 'A' } });
  expect(inbox.onSuccess).toHaveBeenCalledTimes(1);
});

test('si cambia de vista conserva una estadística sin inventar el tiempo de salida', () => {
  jest.useFakeTimers();
  const inbox = setup();
  inbox.unmount();
  inbox.ack(null, compact);
  act(() => { jest.advanceTimersByTime(500); });
  expect(inbox.stats).toHaveLength(1);
  expect(inbox.stats[0].data.meta.closeTiming.clickToRemovedMs).toBeUndefined();
});
