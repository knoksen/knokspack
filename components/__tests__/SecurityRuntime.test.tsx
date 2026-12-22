import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import DashboardPage from '../Dashboard/DashboardPage';
import SecurityDashboardPage from '../Security/SecurityDashboardPage';
import { apiFetch, wpData, scanStatus, type Overview } from '../../services/wpApi';

jest.mock('react-router-dom', () => ({
    NavLink: ({ to, children, className }: { to: string; children: React.ReactNode; className?: string }) =>
        <a href={to} className={className}>{children}</a>,
}));
jest.mock('../../services/wpApi', () => ({
    ...jest.requireActual('../../services/wpApi'),
    apiFetch: jest.fn(),
    wpData: jest.fn(),
}));

const api = apiFetch as jest.Mock;
const data = wpData as jest.Mock;
const settingsUrl = 'https://example.invalid/wp-admin/admin.php?page=knokspack-settings';
const overview: Overview = {
    stats: { views30: 100, visitors30: 20 },
    security: { active: true, moduleListed: true, fileReadable: true, classLoaded: true, firewallEnabled: true, bruteForceEnabled: false, activityLogEnabled: true, blockedIps: 1, lastScan: null, malware: 0, changed: 0 },
    activity: [],
    backups: [],
    ai: { configured: false, provider: 'openai' },
};

beforeEach(() => {
    jest.resetAllMocks();
    data.mockReturnValue({ settingsUrl });
    api.mockResolvedValue(overview);
});

test('live dashboard renders separate accessible actions and provider-specific setup guidance', async () => {
    render(<DashboardPage />);
    expect(await screen.findByText('Not scanned')).toBeInTheDocument();
    const create = screen.getByRole('link', { name: 'Create New Post' });
    expect(create).toHaveAttribute('href', '/ai-assistant');
    expect(create.querySelector('button')).toBeNull();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', settingsUrl);
    expect(screen.getByRole('button', { name: 'Scan Site Now' })).toBeEnabled();
    expect(screen.getByText(/needs a base URL/)).toBeInTheDocument();
});

test('inactive security module disables scanning instead of implying protection', async () => {
    api.mockResolvedValue({ ...overview, security: { ...overview.security, active: false } });
    render(<DashboardPage />);
    expect(await screen.findByText('Module inactive')).toBeInTheDocument();
    const scan = screen.getByRole('button', { name: 'Scan Site Now' });
    expect(scan).toBeDisabled();
    fireEvent.click(scan);
    expect(api).toHaveBeenCalledTimes(1);
});

test('older backend payload remains unknown and never enables the scan button', async () => {
    api.mockResolvedValue({ ...overview, security: { ...overview.security, active: undefined } });
    render(<DashboardPage />);
    expect(await screen.findByText('Status unknown')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scan Site Now' })).toBeDisabled();
});

test('active scanner calls the real scan route and reports signature hits without a clean guarantee', async () => {
    api.mockResolvedValueOnce(overview)
        .mockResolvedValueOnce({ time: '2026-12-22T01:00:00Z', malware: ['test.php'], changed: [] })
        .mockResolvedValueOnce({ ...overview, security: { ...overview.security, lastScan: '2026-12-22T01:00:00Z', malware: 1 } });
    render(<DashboardPage />);
    await screen.findByText('Not scanned');
    fireEvent.click(screen.getByRole('button', { name: 'Scan Site Now' }));
    await waitFor(() => expect(api).toHaveBeenCalledWith('scan', {}));
    expect(await screen.findByText(/Scan finished.*1 signature hit/)).toBeInTheDocument();
    expect(await screen.findByText('1 signature hit(s)')).toBeInTheDocument();
});

test('security page shows real configured flags, count and no sample threat numbers', async () => {
    render(<SecurityDashboardPage />);
    const firewall = screen.getByRole('heading', { name: 'Basic Firewall' }).closest('section')!;
    expect(await within(firewall).findByText('Enabled')).toBeInTheDocument();
    const brute = screen.getByRole('heading', { name: 'Brute Force Protection' }).closest('section')!;
    expect(within(brute).getByText('Disabled')).toBeInTheDocument();
    expect(within(brute).getByText(/1 active IP lockout/)).toBeInTheDocument();
    expect(screen.getByText(/Registry lists module: yes\. File readable: yes\. Class loaded: yes\. Initialized instance: yes\./)).toBeInTheDocument();
    expect(screen.queryByText(/1,283|3 Issues Found|All systems are currently operational/)).not.toBeInTheDocument();
});

test('security API failure is displayed instead of fallback sample metrics', async () => {
    api.mockRejectedValueOnce(new Error('Service unavailable'));
    render(<SecurityDashboardPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Service unavailable');
    expect(screen.queryByText('Enabled')).not.toBeInTheDocument();
    expect(screen.queryByText('Loaded')).not.toBeInTheDocument();
});

test('scanner state distinguishes unknown, inactive, not scanned and zero signature hits', () => {
    expect(scanStatus({ ...overview.security, active: undefined })).toBe('Status unknown');
    expect(scanStatus({ ...overview.security, active: false })).toBe('Module inactive');
    expect(scanStatus(overview.security)).toBe('Not scanned');
    expect(scanStatus({ ...overview.security, lastScan: '2026-12-22T01:00:00Z' })).toBe('No signature hits');
});
