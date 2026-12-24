import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { TextEncoder as NodeTextEncoder } from 'node:util';
import PerformanceDashboardPage from '../Performance/PerformanceDashboardPage';
import { apiFetch, wpData } from '../../services/wpApi';
import type { PerformanceSnapshot } from '../../services/performance';

jest.mock('react-router-dom', () => ({
    NavLink: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>,
}));
jest.mock('../../services/wpApi', () => ({ apiFetch: jest.fn(), wpData: jest.fn() }));
const api = apiFetch as jest.Mock;
const wp = wpData as jest.Mock;
const fixture = (): PerformanceSnapshot => ({
    schemaVersion: 1, generatedAt: '2026-12-24T09:00:00Z', pluginVersion: '3.0.0',
    settings: { enable_cache: true, enable_cdn: false, defer_js: false, enable_lazy_load: true },
    knokspack_page_cache: { files: 3, bytes: 4096, complete: true, directory_state: 'observed' },
    page_cache_dropin_present: true, external_object_cache_active: false, media_editor_supports_webp: true,
    performance_module_loaded: true, wp_cache_constant_enabled: true, cdn_url_configured: false, cache_expiry_seconds: 3600,
});
const lab = (device: string) => ({
    lighthouseVersion: '13.1.0', fetchTime: '2026-12-24T09:00:00.123Z', configSettings: { formFactor: device },
    categories: { performance: { score: 0.81 } },
    audits: { 'total-blocking-time': { id: 'total-blocking-time', numericValue: 0, numericUnit: 'millisecond', scoreDisplayMode: 'numeric' } },
});
function localFile(text: string) {
    const file = new File([text], 'report.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => text });
    return file;
}
beforeEach(() => {
    if (!globalThis.TextEncoder) Object.defineProperty(globalThis, 'TextEncoder', { configurable: true, value: NodeTextEncoder });
    jest.resetAllMocks();
    wp.mockReturnValue({ settingsUrl: 'https://example.invalid/settings' });
    api.mockResolvedValue(fixture());
});

test('live configuration shows observed cache, advisory conflict and settings link, no fake controls', async () => {
    render(<PerformanceDashboardPage />);
    expect(await screen.findByText('4.0 KiB')).toBeInTheDocument();
    expect(screen.getByText('Cache coordination')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Settings' })).toHaveAttribute('href', 'https://example.invalid/settings');
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    expect(screen.getAllByText('No measurement')).toHaveLength(2);
    expect(api).toHaveBeenCalledWith('performance');
});

test('unavailable cache is unknown rather than zero and failed refresh removes old observations', async () => {
    const data = fixture();
    data.knokspack_page_cache = { files: 0, bytes: 0, complete: false, directory_state: 'unavailable' };
    api.mockResolvedValueOnce(data).mockRejectedValueOnce(new Error('fixture-private'));
    render(<PerformanceDashboardPage />);
    expect(await screen.findByText(/Cache directory not observed/)).toBeInTheDocument();
    expect(screen.getAllByText('Unknown')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh diagnostics' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Performance data could not be verified');
    expect(screen.queryByText(/Cache directory not observed/)).not.toBeInTheDocument();
    expect(screen.queryByText('fixture-private')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export diagnostic JSON' })).toBeDisabled();
});

test('local report matches device and zero metrics remain measured; failed replacement clears old report', async () => {
    render(<PerformanceDashboardPage />);
    await screen.findByText('4.0 KiB');
    const input = screen.getByLabelText('Desktop Lighthouse JSON');
    fireEvent.change(input, { target: { files: [localFile(JSON.stringify(lab('desktop')))] } });
    const score = await screen.findByText('Lighthouse performance score');
    const card = score.closest('article')!;
    expect(within(card).getByText('0 ms')).toBeInTheDocument();
    expect(within(card).getAllByText('Not measured')).toHaveLength(4);
    fireEvent.change(input, { target: { files: [localFile(JSON.stringify(lab('mobile')))] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Unsupported report');
    expect(screen.queryByText('Lighthouse performance score')).not.toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(1);
});

test('standalone view never calls WordPress; local imports remain available', () => {
    wp.mockReturnValue(undefined);
    render(<PerformanceDashboardPage />);
    expect(screen.getByText(/Open Knokspack from WordPress admin/)).toBeInTheDocument();
    expect(screen.getByLabelText('Mobile Lighthouse JSON')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh diagnostics' })).toBeDisabled();
    expect(api).not.toHaveBeenCalled();
});
