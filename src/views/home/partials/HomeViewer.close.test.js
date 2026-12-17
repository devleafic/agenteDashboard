import React, { useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import axios from 'axios';
import HomeViewer from './HomeViewer';
import ListFoliosContext from '../../../controladores/FoliosContext';
import SocketContext from '../../../controladores/SocketContext';

jest.mock('axios');
jest.mock('./ToolsV2', () => () => null);
jest.mock('./Call', () => () => null);
jest.mock('./MessageBubble', () => () => null);
jest.mock('./MessageBubbleEmail', () => () => null);
jest.mock('./UploadFile', () => () => null);
jest.mock('./UploadMultipleFiles', () => () => null);
jest.mock('./ElapsedTime', () => () => null);
jest.mock('./SlashCommandMenu', () => () => null);
jest.mock('../../../components/TextSizeControl', () => () => null);
jest.mock('../../../components/PageTitle', () => () => null);
jest.mock('@tinymce/tinymce-react', () => ({}));
jest.mock('@heroui/react', () => {
  const { cloneElement } = require('react');
  const Container = ({ children }) => <>{children}</>;
  const Empty = () => null;
  return {
    Avatar: Empty, Badge: Container, Chip: Container, Snippet: Container, Tooltip: Container,
    ButtonGroup: Container, Dropdown: Empty, DropdownTrigger: Empty, DropdownItem: Empty,
    DropdownMenu: Empty, Input: Empty, Divider: Empty, ToastProvider: Empty,
    Switch: Empty, Textarea: Empty, addToast: jest.fn(),
    Checkbox: ({ children, onValueChange, isSelected, isDisabled }) =>
      <label><input type="checkbox" checked={!!isSelected} disabled={isDisabled}
        onChange={e => onValueChange(e.target.checked)} />{children}</label>,
    Button: ({ children, disabled, onPress, onClick }) =>
      <button disabled={disabled} onClick={onPress || onClick}>{children}</button>,
    Modal: ({ isOpen, children, onOpenChange }) =>
      isOpen ? <div role="dialog">{cloneElement(children, { onDismiss: () => onOpenChange(false) })}</div> : null,
    ModalContent: ({ children, onDismiss }) => children(onDismiss),
    ModalHeader: Container, ModalBody: Container, ModalFooter: Container,
    Select: ({ label, items, onChange }) =>
      <select aria-label={label} onChange={onChange}>
        <option value="">Seleccionar</option>
        {items.map(item => <option key={item.key} value={item.value}>{item.text}</option>)}
      </select>,
  };
});

const userInfo = { _id: 'agent', service: { id: 'service' } };
function Workspace({ account = userInfo }) {
  const [refresh, setRefresh] = useState(0);
  const [active, setActive] = useState('folio1');
  return <HomeViewer show isConnected={1} vFolio={active} setVFolio={setActive}
    userInfo={account} unReadFolios={{}} refresh={refresh} setRefresh={setRefresh} />;
}

test('Finalizar conserva la clasificación tras un rechazo y quita sólo el folio confirmado', async () => {
  const channel = { _id: 'ch', title: 'Chat', name: 'whatsapp', queues: [{ _id: 'q', name: 'Cola' }] };
  const list = { current: ['folio1', 'folio2'].map(id => ({
    folio: { _id: id, channel, queue: 'q', typeFolio: '_MESSAGES_', message: [],
      person: { anchor: id, aliasId: id }, service: { pipelines: [], channels: [channel] } },
    clasifications: [{ _id: 'class1', name: 'Consulta', form: [] }],
  })) };
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const connection = { timeout: jest.fn().mockReturnThis(), emit: jest.fn() };
  axios.get.mockResolvedValue({ data: { plugins: [] } });
  axios.put.mockResolvedValue({});
  const oldUrl = process.env.REACT_APP_CENTRALITA;
  process.env.REACT_APP_CENTRALITA = '/api';
  try {
    await act(async () => {
      render(<ListFoliosContext.Provider value={list}>
        <SocketContext.Provider value={{ connection }}><Workspace /></SocketContext.Provider>
      </ListFoliosContext.Provider>);
    });
    fireEvent.click(await screen.findByText('Finalizar'));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('Clasificación de la conversación'), { target: { value: 'class1' } });
    const submit = dialog.getByText('Finalizar');
    fireEvent.click(submit);
    expect(submit.disabled).toBe(true);
    const requests = () => connection.emit.mock.calls.filter(([name]) => name === 'closeFolio');
    expect(requests()[0][1]).toMatchObject({ folio: 'folio1', classification: 'class1', actionClose: 'end', closeAck: 'compact-v1' });
    act(() => requests()[0][2](null, { success: false, message: 'Conflicto de prueba' }));
    expect(screen.getByText('Conflicto de prueba')).toBeTruthy();
    fireEvent.click(screen.getByText('Cerrar'));
    expect(screen.queryByText('Conflicto de prueba')).toBeNull();
    expect(submit.disabled).toBe(false);
    expect(list.current).toHaveLength(2);
    expect(axios.put).not.toHaveBeenCalled();
    fireEvent.click(submit);
    expect(requests()[1][1].classification).toBe('class1');
    act(() => requests()[1][2](null, { success: true, folioId: 'folio1', closeAck: 'compact-v1' }));
    expect(await screen.findByText('Conversación con: folio2')).toBeTruthy();
    expect(list.current.map(x => x.folio._id)).toEqual(['folio2']);
    expect(axios.put).toHaveBeenCalledTimes(1);
    expect(axios.put.mock.calls[0][1]).toEqual({ folioId: 'folio1' });
    const stats = connection.emit.mock.calls.filter(([name]) => name === 'stats:event');
    expect(stats).toHaveLength(1);
    expect(stats[0][1].meta.closeTiming.clickToRemovedMs).toEqual(expect.any(Number));
  } finally {
    log.mockRestore();
    localStorage.clear();
    if (oldUrl === undefined) delete process.env.REACT_APP_CENTRALITA;
    else process.env.REACT_APP_CENTRALITA = oldUrl;
  }
});

test('Guardar en privado con formulario y recordatorio espera una única confirmación del folio', async () => {
  const channel = { _id: 'ch', title: 'Chat', name: 'whatsapp', queues: [{ _id: 'q', name: 'Cola' }] };
  const list = { current: ['folio1', 'folio2'].map(id => ({
    folio: { _id: id, channel, queue: 'q', typeFolio: '_MESSAGES_', message: [],
      person: { anchor: id, aliasId: id }, service: { pipelines: [], channels: [channel] } },
    clasifications: [{ _id: 'class1', name: 'Consulta', form: [{
      _id: 'field', rtype: 'select', label: 'Motivo', status: true, require: true,
      options: [{ label: 'Entrega', value: 'delivery' }],
    }] }],
  })) };
  const connection = { timeout: jest.fn().mockReturnThis(), emit: jest.fn() };
  const requests = () => connection.emit.mock.calls.filter(([name]) => name === 'closeFolio');
  axios.get.mockResolvedValue({ data: { plugins: [] } });
  axios.post.mockClear().mockResolvedValue({ data: {} });
  const oldUrl = process.env.REACT_APP_CENTRALITA;
  process.env.REACT_APP_CENTRALITA = '/api';
  try {
    await act(async () => {
      render(<ListFoliosContext.Provider value={list}>
        <SocketContext.Provider value={{ connection }}>
          <Workspace account={{ ...userInfo, id: 'agent', assignPrivateAlways: true }} />
        </SocketContext.Provider>
      </ListFoliosContext.Provider>);
    });
    fireEvent.click(await screen.findByText('Continuar más tarde'));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByText('Activar'));
    fireEvent.click(dialog.getByText('10 min'));
    fireEvent.change(dialog.getByLabelText('Clasificación de la conversación'), { target: { value: 'class1' } });
    const category = dialog.getAllByRole('combobox').at(-1);
    fireEvent.change(category, { target: { value: 'delivery' } });
    const submit = dialog.getByText('Guardar y Cerrar');
    fireEvent.click(submit);
    expect(requests()[0][1]).toMatchObject({ folio: 'folio1', classification: 'class1',
      formClassification: { field: 'delivery' }, actionClose: 'save', isFolioAttachedAgent: true });
    act(() => requests()[0][2](new Error('timeout')));
    expect(screen.getByText(/No se pudo confirmar el guardado/)).toBeTruthy();
    expect(axios.post).not.toHaveBeenCalled();
    expect(list.current).toHaveLength(2);
    fireEvent.click(screen.getByText('Cerrar'));
    expect(submit.disabled).toBe(false);
    expect(category.value).toBe('delivery');
    fireEvent.click(submit);
    const success = { success: true, folio: { _id: 'folio1' } };
    await act(async () => {
      requests()[0][2](null, success);
      requests()[1][2](null, success);
    });
    expect(list.current.map(x => x.folio._id)).toEqual(['folio2']);
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(axios.post.mock.calls[0][0]).toBe('/api/reminders');
    expect(axios.post.mock.calls[0][1].folioId).toBe('folio1');
    expect(Math.abs(new Date(axios.post.mock.calls[0][1].dueAt).getTime() - Date.now() - 600000)).toBeLessThan(5000);
  } finally {
    if (oldUrl === undefined) delete process.env.REACT_APP_CENTRALITA;
    else process.env.REACT_APP_CENTRALITA = oldUrl;
  }
});
