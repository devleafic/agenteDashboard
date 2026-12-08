import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import axios from 'axios';
import AgentSessionGate from './AgentSessionGate';

jest.mock('axios');

async function openWorkspace() {
  await act(async () => {
    render(
      <MemoryRouter>
        <Routes>
          <Route path="/" element={<AgentSessionGate><p>Bandeja</p></AgentSessionGate>} />
          <Route path="/login" element={<p>Formulario de acceso</p>} />
        </Routes>
      </MemoryRouter>
    );
  });
}

beforeEach(() => {
  axios.get.mockReset();
  localStorage.setItem('sdToken', 'sesion-de-prueba');
});
afterEach(() => localStorage.clear());

test('exige login cuando no hay sesión', async () => {
  localStorage.removeItem('sdToken');
  await openWorkspace();
  expect(await screen.findByText('Formulario de acceso')).toBeTruthy();
  expect(axios.get).not.toHaveBeenCalled();
});

test.each([401, 403])('vuelve al login si Centralita rechaza la sesión con %i', async status => {
  axios.get.mockRejectedValueOnce({ response: { status } });
  await openWorkspace();
  expect(await screen.findByText('Formulario de acceso')).toBeTruthy();
});

test.each([
  ['una respuesta HTML del túnel', () => axios.get.mockResolvedValueOnce({ data: '<html>ngrok</html>' })],
  ['una interrupción de red', () => axios.get.mockRejectedValueOnce(new Error('Network Error'))],
  ['un servicio temporalmente caído', () => axios.get.mockRejectedValueOnce({ response: { status: 503 } })],
])('permite reintentar tras %s con la misma sesión', async (_, firstResponse) => {
  firstResponse();
  axios.get.mockResolvedValueOnce({ data: { success: true } });
  await openWorkspace();
  const retry = await screen.findByRole('button', { name: 'Reintentar conexión' });
  expect(screen.queryByText('Bandeja')).toBeNull();
  expect(screen.queryByText('Formulario de acceso')).toBeNull();
  expect(localStorage.getItem('sdToken')).toBe('sesion-de-prueba');
  fireEvent.click(retry);
  expect(await screen.findByText('Bandeja')).toBeTruthy();
  expect(axios.get).toHaveBeenCalledTimes(2);
});
