import React from 'react';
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
