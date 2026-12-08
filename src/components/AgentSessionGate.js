import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import axios from 'axios';

export default function AgentSessionGate({ children }) {
  const [state, setState] = useState('checking');
  useEffect(() => {
    if (state !== 'checking') return;
    if (!window.localStorage.getItem('sdToken')) {
      setState('login');
      return;
    }

    const controller = new AbortController();
    axios.get(process.env.REACT_APP_CENTRALITA + '/agent/me/service', {
      signal: controller.signal, timeout: 15000,
    }).then(({ data }) => {
      if (!controller.signal.aborted) setState(data?.success === true ? 'ready' : 'unavailable');
    }).catch(error => {
      if (controller.signal.aborted) return;
      const status = error.response?.status;
      setState(status === 401 || status === 403 ? 'login' : 'unavailable');
    });
    return () => controller.abort();
  }, [state]);

  if (state === 'login') return <Navigate to="/login" replace />;
  if (state === 'ready') return children;
  return (
    <main className="min-h-screen grid place-items-center p-6">
      {state === 'checking' ? <p role="status">Conectando con Centralita…</p> : (
        <div role="alert" className="text-center">
          <p>No se pudo conectar con Centralita para abrir tu espacio de trabajo.</p>
          <button type="button" className="mt-4 underline" onClick={() => setState('checking')}>
            Reintentar conexión
          </button>
        </div>
      )}
    </main>
  );
}
