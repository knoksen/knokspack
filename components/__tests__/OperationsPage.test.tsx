import React from 'react';
import { TextEncoder as NodeTextEncoder } from 'node:util';
import { render, screen, fireEvent, within } from '@testing-library/react';
import OperationsPage from '../Operations/OperationsPage';
import { apiFetch, wpData } from '../../services/wpApi';
import { JOB_IDS, MODULE_IDS, TABLE_IDS, type OperationsSnapshot } from '../../services/operations';

jest.mock('react-router-dom', () => ({
    NavLink: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>,
}));
jest.mock('../../services/wpApi', () => ({ apiFetch: jest.fn(), wpData: jest.fn() }));
const api = apiFetch as jest.Mock;
const wp = wpData as jest.Mock;
const fixture = (): OperationsSnapshot => ({
    schemaVersion: 1, generatedAt: '2026-12-22T02:00:00+00:00', pluginVersion: '3.0.0',
    modules: MODULE_IDS.map((id, i) => ({ id, registered: true, readable: i !== 0, included: i !== 0 })),
    tables: TABLE_IDS.map(id => ({ id, present: true })),
    jobs: JOB_IDS.map(id => ({ id, expected: false, handlerRegistered: true, nextRunAt: null })),
    cron: { automaticSpawnDisabled: false }, security: { initialized: false },
    backup: { initialized: true, scheduleEnabled: false, recordStatus: 'none', latestCompletedDbTime: null },
    analytics: { trackingConfigured: false }, ai: { provider: 'openai', configured: false },
});

beforeEach(() => {
    if (!globalThis.TextEncoder) Object.defineProperty(globalThis, 'TextEncoder', { value: NodeTextEncoder, configurable: true });
    jest.resetAllMocks();
    wp.mockReturnValue({ settingsUrl: 'https://example.invalid/settings' });
    api.mockResolvedValue(fixture());
});

test('shows live bounded inventory, subsystem information and export after successful read', async () => {
    render(<OperationsPage />);
    expect(await screen.findByText('12/13')).toBeInTheDocument();
    expect(screen.getByText('5/5')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export JSON' })).toBeEnabled();
    expect(api).toHaveBeenCalledWith('operations');
    expect(screen.getByText(/No requests were sent to the provider/)).toBeInTheDocument();
});

test('filter isolates only modules needing attention', async () => {
    render(<OperationsPage />);
    await screen.findByText('12/13');
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(14);
    fireEvent.change(screen.getByLabelText('Filter'), { target: { value: 'attention' } });
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByText('File unavailable')).toBeInTheDocument();
});

test('refresh failure removes prior values and disables export', async () => {
    api.mockResolvedValueOnce(fixture()).mockRejectedValueOnce(new Error('fixture-private'));
    render(<OperationsPage />);
    await screen.findByText('12/13');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Operations data could not be verified');
    expect(screen.queryByText('12/13')).not.toBeInTheDocument();
    expect(screen.queryByText('fixture-private')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export JSON' })).toBeDisabled();
});

test('standalone mode never fetches or shows sample values', () => {
    wp.mockReturnValue(undefined);
    render(<OperationsPage />);
    expect(screen.getByText(/Open Knokspack from the WordPress admin/)).toBeInTheDocument();
    expect(api).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Export JSON' })).toBeDisabled();
});

test('action center lists observed findings and filter distinguishes review from attention', async () => {
    render(<OperationsPage />);
    await screen.findByRole('heading', { name: 'Action center' });
    const section = screen.getByRole('region', { name: 'Action center' });
    expect(within(section).getByText('Registered security module instance was not initialized.')).toBeInTheDocument();
    fireEvent.change(within(section).getByLabelText('Finding filter'), { target: { value: 'review' } });
    expect(within(section).queryByText('Registered security module instance was not initialized.')).not.toBeInTheDocument();
    expect(within(section).getByText('No completed backup record was found.')).toBeInTheDocument();
});

function localFile(content: string, name = 'snapshot.json') {
    const file = new File([content], name, { type: 'application/json' });
    Object.defineProperty(file, 'text', { value: async () => content });
    return file;
}

test('comparison requires explicit same-installation confirmation and clears imported metadata', async () => {
    render(<OperationsPage />);
    await screen.findByRole('heading', { name: 'Before / after comparison' });
    const earlier = fixture();
    earlier.generatedAt = '2026-12-22T01:00:00Z';
    earlier.security.initialized = true;
    const input = screen.getByLabelText('Baseline JSON file');
    fireEvent.change(input, { target: { files: [localFile(JSON.stringify(earlier))] } });
    const confirmation = await screen.findByRole('checkbox', { name: /I confirm both snapshots/ });
    expect(screen.queryByRole('table', { name: 'Snapshot differences' })).not.toBeInTheDocument();
    fireEvent.click(confirmation);
    const differences = await screen.findByRole('table', { name: 'Snapshot differences' });
    expect(within(differences).getByText('security:initialized')).toBeInTheDocument();
    expect(within(differences).getByText('Yes')).toBeInTheDocument();
    expect(within(differences).getByText('No')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear baseline' }));
    expect(screen.queryByRole('table', { name: 'Snapshot differences' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /I confirm both snapshots/ })).not.toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(1);
});

test('invalid or oversized local file does not expose raw content or upload', async () => {
    render(<OperationsPage />);
    await screen.findByRole('heading', { name: 'Before / after comparison' });
    const input = screen.getByLabelText('Baseline JSON file');
    fireEvent.change(input, { target: { files: [localFile('fixture-private')] } });
    expect(await screen.findByRole('alert')).toHaveTextContent('not a supported Knokspack operations snapshot');
    expect(screen.queryByText('fixture-private')).not.toBeInTheDocument();
    fireEvent.change(input, { target: { files: [localFile(' '.repeat(65537))] } });
    expect(await screen.findByText(/Select a JSON snapshot of 64 KiB or less/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /I confirm both snapshots/ })).not.toBeInTheDocument();
    expect(api).toHaveBeenCalledTimes(1);
});

test('failed refresh hides comparison and action center rather than showing old live findings', async () => {
    api.mockResolvedValueOnce(fixture()).mockRejectedValueOnce(new Error('fixture-private'));
    render(<OperationsPage />);
    await screen.findByRole('heading', { name: 'Action center' });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Operations data could not be verified');
    expect(screen.queryByRole('heading', { name: 'Action center' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Before / after comparison' })).not.toBeInTheDocument();
});
