import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { TextEncoder as NodeTextEncoder } from 'node:util';
import IntegrationsPage from '../Integrations/IntegrationsPage';
import { apiFetch, wpData } from '../../services/wpApi';
import { JOB_IDS, MODULE_IDS, TABLE_IDS, type OperationsSnapshot } from '../../services/operations';

jest.mock('react-router-dom', () => ({
    NavLink: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>,
}));
jest.mock('../../services/wpApi', () => ({ apiFetch: jest.fn(), wpData: jest.fn() }));
const api = apiFetch as jest.Mock;
const wp = wpData as jest.Mock;
const snapshot = (): OperationsSnapshot => ({
    schemaVersion: 1, generatedAt: '2026-12-22T05:00:00Z', pluginVersion: '3.0.0',
    modules: MODULE_IDS.map(id => ({ id, registered: true, readable: true, included: true })),
    tables: TABLE_IDS.map(id => ({ id, present: true })),
    jobs: JOB_IDS.map((id, i) => ({ id, expected: i !== 2, handlerRegistered: true, nextRunAt: i === 0 ? '2026-12-22T05:05:00Z' : i === 1 ? '2026-12-22T04:59:00Z' : null })),
    cron: { automaticSpawnDisabled: false }, security: { initialized: true },
    backup: { initialized: true, scheduleEnabled: false, recordStatus: 'none', latestCompletedDbTime: null },
    analytics: { trackingConfigured: false }, ai: { provider: 'openai', configured: true },
});
const evidence = () => ({
    schemaVersion: 1, kind: 'knokspack-automation-evidence', advisoryOnly: true,
    observations: [{ connector: 'n8n', scope: 'loopback-http', checkedAt: '2026-12-22T05:00:00Z',
        elapsedMs: 22, status: 'http_response', httpStatus: 200 }],
});

beforeEach(() => {
    if (!globalThis.TextEncoder) Object.defineProperty(globalThis, 'TextEncoder', { value: NodeTextEncoder, configurable: true });
    jest.resetAllMocks();
    wp.mockReturnValue({ settingsUrl: 'https://example.invalid/settings' });
    api.mockResolvedValue(snapshot());
});

test('live WordPress shows actual three hooks and no fake connectivity button', async () => {
    render(<IntegrationsPage />);
    const table = await screen.findByRole('table', { name: 'WordPress scheduled workflows' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getByText('Due / past due')).toBeInTheDocument();
    expect(within(table).getByText('Not expected')).toBeInTheDocument();
    expect(screen.getAllByText('Not observed')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Connect/i })).not.toBeInTheDocument();
    expect(api).toHaveBeenCalledWith('operations');
});

test('refresh failure clears stale schedule but does not fabricate status', async () => {
    api.mockResolvedValueOnce(snapshot()).mockRejectedValueOnce(new Error('fixture-private'));
    render(<IntegrationsPage />);
    await screen.findByRole('table', { name: 'WordPress scheduled workflows' });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh WordPress' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('WordPress data could not be verified');
    expect(screen.queryByRole('table', { name: 'WordPress scheduled workflows' })).not.toBeInTheDocument();
    expect(screen.queryByText('fixture-private')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export review JSON' })).toBeDisabled();
});

function localFile(content: string) {
    const file = new File([content], 'report.json', { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => content });
    return file;
}

test('local evidence shows only an unauthenticated observation, never calls a connector', async () => {
    render(<IntegrationsPage />);
    await screen.findByRole('table', { name: 'WordPress scheduled workflows' });
    fireEvent.change(screen.getByLabelText('Collector JSON file'), { target: { files: [localFile(JSON.stringify(evidence()))] } });
    expect(await screen.findByText('HTTP 200 observed')).toBeInTheDocument();
    expect(screen.getByText(/Source identity is not authenticated/)).toBeInTheDocument();
    expect(screen.getByText('Imported observation')).toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Clear evidence' }));
    expect(screen.queryByText('HTTP 200 observed')).not.toBeInTheDocument();
    expect(screen.getAllByText('Not observed')).toHaveLength(2);
});

test('invalid replacement drops previous evidence and does not repeat raw content', async () => {
    render(<IntegrationsPage />);
    await screen.findByRole('table', { name: 'WordPress scheduled workflows' });
    const input = screen.getByLabelText('Collector JSON file');
    fireEvent.change(input, { target: { files: [localFile(JSON.stringify(evidence()))] } });
    await screen.findByText('HTTP 200 observed');
    fireEvent.change(input, { target: { files: [localFile('fixture-private')] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid or unsupported automation evidence file');
    expect(screen.queryByText('HTTP 200 observed')).not.toBeInTheDocument();
    expect(screen.queryByText('fixture-private')).not.toBeInTheDocument();
});

test('standalone mode never requests WordPress or displays schedules', () => {
    wp.mockReturnValue(undefined);
    render(<IntegrationsPage />);
    expect(screen.getByText(/Open Knokspack from the WordPress admin/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh WordPress' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Export review JSON' })).toBeDisabled();
    expect(api).not.toHaveBeenCalled();
});
