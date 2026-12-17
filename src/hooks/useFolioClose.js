import { useLayoutEffect, useRef } from 'react';

// Más que la espera ordinaria de sesión y las dos consultas a DataStorage.
// Un timeout deja el resultado incierto. Nunca reintentar de forma automática.
const CLOSE_TIMEOUT_MS = 90000;
const UNCONFIRMED = 'No se pudo confirmar el cierre. Actualiza la bandeja y verifica el folio antes de volver a intentarlo.';
const SAVE_UNCONFIRMED = 'No se pudo confirmar el guardado. Actualiza la bandeja y revisa el folio, el inbox privado y el recordatorio antes de volver a intentarlo.';
const elapsed = (start, end) => Math.max(0, Math.round(end - start));

function emitStats(connection, payload) {
  try {
    connection.emit('stats:event', payload);
  } catch {
    // Una falla de telemetría nunca debe repetir el cierre.
    console.warn('No se pudo registrar la estadística del folio.');
  }
}

function closeTiming(result, started, sent, ack) {
  const timing = {
    ack: result.closeAck === 'compact-v1' ? 'compact-v1' : 'legacy',
    clickToSendMs: elapsed(started, sent),
    clickToAckMs: elapsed(started, ack),
  };
  if (timing.ack === 'compact-v1') {
    const server = result.timing;
    for (const key of ['authMs', 'storageMs', 'postCloseMs', 'serverMs']) {
      if (Number.isFinite(server?.[key]) && server[key] >= 0) timing[key] = server[key];
    }
    if (['service', 'lookup'].includes(server?.channelSource)) timing.channelSource = server.channelSource;
  }
  return timing;
}

// Vive en la bandeja: al quitar el último folio se desmonta CommentsV2.
export default function useFolioClose(listFolios, userInfo, removeAssignment, setRefresh) {
  const pending = useRef(new Set());
  const commits = useRef(new Map());

  useLayoutEffect(() => {
    // El DOM de la lista ya refleja la baja. No depender de requestAnimationFrame
    // (puede detenerse en segundo plano) ni de la hora del servidor.
    for (const [row, finish] of commits.current) {
      if (!listFolios.current.includes(row)) finish(true);
    }
  });

  return ({ connection, row, request, started, onSuccess, onFailure }) => {
    const id = request.folio;
    const end = request.actionClose === 'end';
    const unconfirmed = end ? UNCONFIRMED : SAVE_UNCONFIRMED;
    if (pending.current.has(id)) return;
    if (!connection?.emit || connection.connected === false || !listFolios.current.includes(row)) {
      onFailure('Revisa tu conexión y actualiza la bandeja antes de continuar.');
      return;
    }
    pending.current.add(id);
    const sent = performance.now();
    let settled = false;
    let saveTimer;
    const receive = (result) => {
      if (settled) return;
      settled = true;
      if (saveTimer) clearTimeout(saveTimer);
      pending.current.delete(id);
      const ack = performance.now();
      if (!result?.success) {
        const uncertain = !result || /TIMEOUT|REQUEST_BUS|DATASTORAGE_/.test(result.error || '');
        onFailure(uncertain ? unconfirmed : result.message || 'No se pudo completar la operación.');
        return;
      }
      const confirmedId = result.closeAck === 'compact-v1' ? result.folioId : result.folio?._id;
      if (result.ignored || confirmedId !== id) {
        onFailure(unconfirmed);
        return;
      }

      const now = new Date().toISOString();
      const event = {
        token: request.token, type: end ? 'folio:finalize' : 'folio:save',
        agentId: userInfo?._id, folioId: id, serviceId: userInfo?.service?.id,
        eventAt: now, [end ? 'finalizedAt' : 'savedAt']: now,
      };
      // Una confirmación tardía no puede quitar la última fila ni una reasignación del mismo ID.
      const index = listFolios.current.indexOf(row);
      if (end) {
        const timing = closeTiming(result, started, sent, ack);
        event.meta = { closeTiming: timing };
        if (index >= 0) {
          const finish = (committed) => {
            if (!commits.current.delete(row)) return;
            clearTimeout(fallback);
            if (committed) {
              const removed = performance.now();
              timing.clickToRemovedMs = elapsed(started, removed);
              timing.ackToRemovedMs = elapsed(ack, removed);
            }
            emitStats(connection, event);
          };
          // Conservar el evento si el asesor cambia de vista antes del commit.
          const fallback = setTimeout(() => finish(false), 250);
          commits.current.set(row, finish);
        }
      }
      if (!end || index < 0) emitStats(connection, event);
      if (index >= 0) {
        listFolios.current.splice(index, 1);
        removeAssignment(id);
        setRefresh(prev => prev + 1);
      }
      onSuccess();
    };

    try {
      if (end) {
        connection.timeout(CLOSE_TIMEOUT_MS).emit('closeFolio', { ...request, closeAck: 'compact-v1' },
          (err, result) => receive(err ? null : result));
      } else if (typeof connection.timeout === 'function') {
        // Keep the historical save payload. Socket.IO removes a pending
        // callback on timeout or disconnect, without resending the operation.
        connection.timeout(CLOSE_TIMEOUT_MS).emit('closeFolio', request,
          (err, result) => receive(err ? null : result));
      } else {
        saveTimer = setTimeout(() => receive(null), CLOSE_TIMEOUT_MS);
        connection.emit('closeFolio', request, receive);
      }
    } catch {
      receive(null);
    }
  };
}
