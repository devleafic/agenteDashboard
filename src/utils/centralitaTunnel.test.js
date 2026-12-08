import { usesCentralitaTunnel } from './centralitaTunnel';

test.each(['ngrok-free.dev', 'ngrok-free.app'])('identifica el túnel HTTPS configurado en %s', domain => {
  const api = 'https://piloto.' + domain;
  expect(usesCentralitaTunnel(api + '/agent/me/service', api)).toBe(true);
  expect(usesCentralitaTunnel('https://otro.' + domain + '/agent/me/service', api)).toBe(false);
});

test.each([
  'http://localhost:3031', 'https://centralita.example.com', 'https://piloto.ngrok-free.dev.example.com',
  'http://piloto.ngrok-free.dev',
])('respeta los otros entornos: %s', api => {
  expect(usesCentralitaTunnel(api + '/agent/me/service', api)).toBe(false);
});
