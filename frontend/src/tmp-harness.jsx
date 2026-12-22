import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';
import './styles/index.css';
let n = 0;
window.calls = [];
window.fetch = async (input, init) => {
  const req = input instanceof Request ? input : new Request(input, init);
  const body = req.method === 'GET' ? null : await req.clone().json();
  window.calls.push({ m: req.method, u: req.url.replace(location.origin, ''), body });
  let data;
  if (req.url.includes('/preview')) { if (!n || req.url.includes('refresh=true')) n++; data = { previewId: `id-${n}`, generatedAt: new Date().toISOString(), writtenBy: n === 1 ? 'Gemini' : null, subject: 'Weekly SEO overview — Example Ltd', html: `<h1>Email version ${n}</h1>` }; await new Promise((r) => setTimeout(r, 300)); }
  else if (req.url.includes('/send')) {
    if (window.expire) return new Response(JSON.stringify({ message: 'This preview is no longer available. Click Regenerate, check the email, then send it.' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
    data = { sent: true, recipients: body.to, subject: 'x' };
  } else data = { recipients: ['client@example.com', 'team@example.com'], dailyReport: false, weeklyReport: true, monthlyReport: false, alertsEnabled: false, alertTypes: [], lastSent: {}, emailConfigured: true };
  return new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const { store } = await import('./app/store.js');
const { default: Panel } = await import('./features/notifications/ClientNotificationsPanel.jsx');
ReactDOM.createRoot(document.getElementById('root')).render(<Provider store={store}><Panel workspaceId="w" clientId="c" /></Provider>);
