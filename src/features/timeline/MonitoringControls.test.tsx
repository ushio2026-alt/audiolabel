// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MonitoringControls } from './MonitoringControls';
import { ListeningSession } from './listening-session';
import { TooltipProvider } from '../../components/ui/controls';
vi.mock('./AudioSettings', () => ({ AudioSettings: () => null }));
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
function setup() {
  let finish!: () => void;
  const configurePlayback = vi.fn(() => new Promise<void>(resolve => { finish = resolve; }));
  const session = new ListeningSession({ configurePlayback, measureSelectionPeak: vi.fn() }, () => {});
  act(() => root.render(<TooltipProvider><MonitoringControls selection={[0, 1]} fileLevel={{generation: 1, peak: 0.5}} session={session} /></TooltipProvider>));
  return { configurePlayback, finish: () => finish(), session };
}
it('starts synchronization immediately but never flashes the indicator for a fast result', async () => {
  const { configurePlayback, finish } = setup();
  expect(configurePlayback).toHaveBeenCalledOnce();
  expect(host.querySelector('.monitor-pending .spinner')).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(100); finish(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(host.querySelector('.monitor-pending .spinner')).toBeNull();
});
it('shows only a slow synchronization, hides it immediately on completion and restarts the delay', async () => {
  const { finish, session } = setup();
  await act(async () => { await vi.advanceTimersByTimeAsync(199); });
  expect(host.querySelector('.monitor-pending .spinner')).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(host.querySelector('.monitor-pending .spinner')).not.toBeNull();
  await act(async () => finish());
  expect(host.querySelector('.monitor-pending .spinner')).toBeNull();
  act(() => session.update({ mutedChannels: 0, soloChannels: 0 }));
  expect(host.querySelector('.monitor-pending .spinner')).toBeNull();
  await act(async () => finish());
  expect(vi.getTimerCount()).toBe(0);
});
