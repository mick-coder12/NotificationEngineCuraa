import {useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';

const api = axios.create({ baseURL: 'http://localhost:4000/api' });
type Channel = 'EMAIL' | 'SMS';
type Mode = 'HEALTHY' | 'SLOW' | 'FAIL_503';

const badgeColor: Record<string, string> = {
  SCHEDULED: 'bg-blue-100 text-blue-800',
  PROCESSING: 'bg-amber-100 text-amber-800',
  DELIVERED: 'bg-green-100 text-green-800',
  FAILED: 'bg-red-100 text-red-800',
  CANCELLED: 'bg-gray-200 text-gray-700',
};

interface Attempt {
  id: number;
  attempt_number: number;
  channel: Channel;
  status: string;
  latency_ms: number;
  error_message: string | null;
}

interface NotificationItem {
  id: string;
  recipient: string;
  primary_channel: Channel;
  fallback_channel: Channel | null;
  status: string;
  scheduled_at: string;
  attempts: Attempt[];
}

export default function App() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<'schedule' | 'dashboard'>('schedule');


  const [recipient, setRecipient] = useState('');
  const [message, setMessage] = useState('');
  const [primaryChannel, setPrimaryChannel] = useState<Channel>('EMAIL');
  const [fallbackChannel, setFallbackChannel] = useState<string>('SMS');
  const [delaySeconds, setDelaySeconds] = useState(0);


  const [statusFilter, setStatusFilter] = useState('ALL');
  const [channelFilter, setChannelFilter] = useState('ALL');
  const [openId, setOpenId] = useState<string | null>(null);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['notifications'] });
    qc.invalidateQueries({ queryKey: ['metrics'] });
  };

  const notifsQ = useQuery({
    queryKey: ['notifications', statusFilter, channelFilter],
    queryFn: async () =>
      (await api.get<NotificationItem[]>('/notifications', {
        params: { status: statusFilter, channel: channelFilter },
      })).data,
    refetchInterval: 2000,
  });

  const metricsQ = useQuery({
    queryKey: ['metrics'],
    queryFn: async () => (await api.get('/metrics')).data,
    refetchInterval: 2000,
  });

  const providersQ = useQuery({
    queryKey: ['providers'],
    queryFn: async () => (await api.get('/providers')).data as Record<Channel, Mode>,
  });

  const createMut = useMutation({
    mutationFn: () =>
      api.post('/notifications', {
        recipient,
        message,
        primaryChannel,
        fallbackChannel: fallbackChannel || null,
        delaySeconds: Number(delaySeconds),
      }),
    onSuccess: () => {
      setRecipient('');
      setMessage('');
      refresh();
    },
  });

  const burstMut = useMutation({
    mutationFn: () => api.post('/notifications/burst'),
    onSuccess: () => {
      refresh();
      setTab('dashboard');
    },
  });

  const modeMut = useMutation({
    mutationFn: ({ ch, mode }: { ch: Channel; mode: Mode }) => api.put(`/providers/${ch}`, { mode }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['providers'] }),
  });

  const cancelMut = useMutation({
    mutationFn: (id: string) => api.patch(`/notifications/${id}/cancel`),
    onSuccess: refresh,
  });

  const rescheduleMut = useMutation({
    mutationFn: (id: string) => api.patch(`/notifications/${id}/reschedule`, { delaySeconds: 30 }),
    onSuccess: refresh,
  });

  return (
    <div className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Nav */}
        <div className="flex items-center justify-between bg-white p-4 rounded-lg border">
          <h1 className="text-lg font-bold">Notification & Fallback Engine</h1>
          <div className="flex gap-2">
            <button
              onClick={() => setTab('schedule')}
              className={`px-4 py-2 rounded text-sm font-medium ${tab === 'schedule' ? 'bg-blue-600 text-white' : 'bg-slate-100'}`}
            >
              Schedule Notification
            </button>
            <button
              onClick={() => setTab('dashboard')}
              className={`px-4 py-2 rounded text-sm font-medium ${tab === 'dashboard' ? 'bg-blue-600 text-white' : 'bg-slate-100'}`}
            >
              Delivery & Queue Dashboard
            </button>
          </div>
        </div>
 
        {tab === 'schedule' && (
          <div className="max-w-xl mx-auto bg-white p-6 rounded-lg border space-y-4">
            <div className="flex justify-between items-center">
              <h2 className="font-semibold">New Notification</h2>
              <button
                onClick={() => burstMut.mutate()}
                disabled={burstMut.isPending}
                className="px-3 py-1.5 bg-amber-500 text-white text-sm rounded"
              >
                {burstMut.isPending ? 'Queueing...' : 'Burst 15 Test Notifications'}
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                createMut.mutate();
              }}
              className="space-y-3"
            >
              <input
                required
                placeholder="Recipient (email or phone)"
                value={recipient}
                onChange={(e) => setRecipient(e.target.value)}
                className="w-full border rounded px-3 py-2 text-sm"
              />
              <textarea
                required
                rows={3}
                placeholder="Message body"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                className="w-full border rounded px-3 py-2 text-sm"
              />
              <div className="grid grid-cols-3 gap-3">
                <select
                  value={primaryChannel}
                  onChange={(e) => {
                    const ch = e.target.value as Channel;
                    setPrimaryChannel(ch);
                    setFallbackChannel(ch === 'EMAIL' ? 'SMS' : 'EMAIL');
                  }}
                  className="border rounded px-2 py-2 text-sm"
                >
                  <option value="EMAIL">Primary: EMAIL</option>
                  <option value="SMS">Primary: SMS</option>
                </select>
                <select
                  value={fallbackChannel}
                  onChange={(e) => setFallbackChannel(e.target.value)}
                  className="border rounded px-2 py-2 text-sm"
                >
                  <option value="">No Fallback</option>
                  <option value={primaryChannel === 'EMAIL' ? 'SMS' : 'EMAIL'}>
                    Fallback: {primaryChannel === 'EMAIL' ? 'SMS' : 'EMAIL'}
                  </option>
                </select>
                <input
                  type="number"
                  min={0}
                  value={delaySeconds}
                  onChange={(e) => setDelaySeconds(Number(e.target.value))}
                  placeholder="Delay (sec)"
                  className="border rounded px-2 py-2 text-sm"
                />
              </div>
              <p className="text-xs text-slate-500">Delay = 0 for Immediate, or enter seconds (e.g. 20).</p>
              <button
                type="submit"
                disabled={createMut.isPending}
                className="w-full py-2 bg-blue-600 text-white rounded text-sm font-medium"
              >
                {createMut.isPending ? 'Scheduling...' : 'Schedule Notification'}
              </button>
            </form>

            {createMut.isSuccess && <p className="text-sm text-green-700">Accepted (202) and queued!</p>}
            {createMut.isError && <p className="text-sm text-red-600">Failed to schedule notification.</p>}
          </div>
        )}

        {tab === 'dashboard' && (
          <div className="space-y-5">
            {/* Mock Provider Control Panel */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(['EMAIL', 'SMS'] as Channel[]).map((ch) => (
                <div key={ch} className="bg-white p-4 rounded-lg border flex items-center justify-between">
                  <span className="font-semibold text-sm">{ch} Provider</span>
                  <div className="flex gap-2">
                    {(['HEALTHY', 'SLOW', 'FAIL_503'] as Mode[]).map((m) => (
                      <button
                        key={m}
                        onClick={() => modeMut.mutate({ ch, mode: m })}
                        className={`px-2.5 py-1 rounded text-xs font-medium ${
                          providersQ.data?.[ch] === m ? 'bg-slate-900 text-white' : 'bg-slate-100'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-5 gap-3">
              {['waiting', 'delayed', 'active', 'completed', 'failed'].map((k) => (
                <div key={k} className="bg-white p-4 rounded-lg border text-center">
                  <div className="text-xs uppercase text-slate-500">{k}</div>
                  <div className="text-2xl font-bold">{metricsQ.data?.[k] ?? 0}</div>
                </div>
              ))}
            </div>

    
            <div className="bg-white p-4 rounded-lg border space-y-3">
              <div className="flex gap-3">
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="border rounded px-2 py-1 text-sm"
                >
                  {['ALL', 'SCHEDULED', 'PROCESSING', 'DELIVERED', 'FAILED', 'CANCELLED'].map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                <select
                  value={channelFilter}
                  onChange={(e) => setChannelFilter(e.target.value)}
                  className="border rounded px-2 py-1 text-sm"
                >
                  {['ALL', 'EMAIL', 'SMS'].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>

              {notifsQ.isLoading ? (
                <p className="text-sm text-slate-500">Loading...</p>
              ) : (
                <table className="w-full text-sm text-left border-collapse">
                  <thead>
                    <tr className="border-b text-slate-500">
                      <th className="py-2">Recipient</th>
                      <th>Channels</th>
                      <th>Status</th>
                      <th>Scheduled</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(notifsQ.data || []).map((n) => (
                      <>
                        <tr key={n.id} className="border-b">
                          <td className="py-2">{n.recipient}</td>
                          <td>
                            {n.primary_channel}
                            {n.fallback_channel ? ` → ${n.fallback_channel}` : ''}
                          </td>
                          <td>
                            <span className={`px-2 py-0.5 rounded text-xs font-medium ${badgeColor[n.status]}`}>
                              {n.status}
                            </span>
                          </td>
                          <td>{new Date(n.scheduled_at).toLocaleTimeString()}</td>
                          <td className="flex gap-2 py-2">
                            <button
                              onClick={() => setOpenId(openId === n.id ? null : n.id)}
                              className="text-blue-600 underline text-xs"
                            >
                              Logs ({n.attempts.length})
                            </button>
                            {n.status === 'SCHEDULED' && (
                              <>
                                <button
                                  onClick={() => cancelMut.mutate(n.id)}
                                  className="text-red-600 underline text-xs"
                                >
                                  Cancel
                                </button>
                                <button
                                  onClick={() => rescheduleMut.mutate(n.id)}
                                  className="text-amber-600 underline text-xs"
                                >
                                  +30s
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                        {openId === n.id && (
                          <tr className="bg-slate-50 border-b">
                            <td colSpan={5} className="p-3">
                              {n.attempts.length === 0 ? (
                                <span className="text-xs text-slate-500">No delivery attempts yet.</span>
                              ) : (
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="text-slate-500">
                                      <th>Attempt #</th>
                                      <th>Channel</th>
                                      <th>Status</th>
                                      <th>Latency</th>
                                      <th>Error</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {n.attempts.map((a) => (
                                      <tr key={a.id}>
                                        <td>{a.attempt_number}</td>
                                        <td>{a.channel}</td>
                                        <td>{a.status}</td>
                                        <td>{a.latency_ms}ms</td>
                                        <td className="text-red-600">{a.error_message || '-'}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                            </td>
                          </tr>
                        )}
                      </>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}