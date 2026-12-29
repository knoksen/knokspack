import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import BackupDashboardPage from '../Backup/BackupDashboardPage';
import { apiFetch, wpData } from '../../services/wpApi';

jest.mock('../../services/wpApi', () => ({ apiFetch: jest.fn(), wpData: jest.fn() }));
const read = apiFetch as jest.Mock;
const row = { type: 'full', created_at: '2026-12-15 10:22:00', size: '2345', status: 'failed' };

beforeEach(() => {
    jest.resetAllMocks();
    (wpData as jest.Mock).mockReturnValue({});
});

it('shows only records and clears them when refresh fails', async () => {
    read.mockResolvedValueOnce({ backupHistoryAvailable: true, backups: [row] })
        .mockRejectedValueOnce(new Error('private detail'));
    render(<BackupDashboardPage />);
    expect(await screen.findByText('failed')).toBeInTheDocument();
    expect(screen.getByText('2345')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await screen.findByRole('alert');
    expect(screen.queryByText('failed')).toBeNull();
    expect(screen.queryByText(/private detail/)).toBeNull();
    expect(read.mock.calls).toEqual([['overview'], ['overview']]);
});

it('distinguishes an empty history from an unavailable one', async () => {
    read.mockResolvedValue({ backupHistoryAvailable: true, backups: [] });
    render(<BackupDashboardPage />);
    expect(await screen.findByText('No backup records found.')).toBeInTheDocument();
});

it.each([
    { backupHistoryAvailable: false, backups: [] },
    { backups: [] },
    { backupHistoryAvailable: true, backups: [{}] },
])('fails closed on missing or malformed history', async data => {
    read.mockResolvedValue(data);
    render(<BackupDashboardPage />);
    await screen.findByRole('alert');
    expect(screen.queryByRole('table')).toBeNull();
});

it('does not simulate a backup outside WordPress', async () => {
    (wpData as jest.Mock).mockReturnValue(undefined);
    render(<BackupDashboardPage />);
    await screen.findByRole('alert');
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByRole('button')).toBeDisabled();
});
