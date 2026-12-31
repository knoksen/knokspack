
import React, { useContext, useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { UserContext } from '../../contexts/UserContext';
import Button from '../Button';
import Modal from '../common/Modal';
import { ShieldIcon, ZapIcon, ChartBarIcon, ArchiveBoxIcon, SearchIcon } from '../../constants';
import { apiFetch, wpData, scanStatus, type Overview } from '../../services/wpApi';

type ScanResult = { time: string; malware: string[]; changed: string[] };

const ACTION_LABELS: Record<string, string> = {
    login: 'Signed in',
    failed_login: 'Failed login',
    blocked_request: 'Request blocked by firewall',
};

const fmtDate = (value: string | null) => {
    if (!value) return 'never';
    const d = new Date(value.includes('T') ? value : value.replace(' ', 'T') + 'Z');
    return isNaN(d.getTime()) ? value : d.toLocaleString();
};

const OverviewCard: React.FC<{ title: string, value: string, link: string, icon: React.ReactNode }> = ({ title, value, link, icon }) => (
    <NavLink to={link} className="bg-white p-6 rounded-lg shadow-md hover:shadow-xl hover:scale-105 transition-all duration-300 flex flex-col justify-between">
        <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold text-knokspack-dark">{title}</h3>
            <div className="text-knokspack-primary">{icon}</div>
        </div>
        <p className="text-2xl sm:text-3xl break-words font-bold text-knokspack-dark mt-4">{value}</p>
        <p className="text-sm font-medium text-knokspack-primary mt-2">View Dashboard &rarr;</p>
    </NavLink>
);

const quickActionClasses = "text-left w-full bg-knokspack-primary-light p-4 rounded-lg flex items-center gap-3 hover:bg-blue-200 transition-colors focus-visible:ring-2 focus-visible:ring-knokspack-primary disabled:opacity-50 disabled:cursor-not-allowed";
const QuickActionButton: React.FC<{ children: React.ReactNode, onClick?: () => void, href?: string, disabled?: boolean }> = ({ children, onClick, href, disabled }) => {
    if (href) return <NavLink to={href} className={quickActionClasses}>{children}</NavLink>;
    return <button type="button" onClick={onClick} disabled={disabled} className={quickActionClasses}>{children}</button>;
};

const ActivityItem: React.FC<{ item: Overview['activity'][number] }> = ({ item }) => {
    const details = item.details ? Object.entries(item.details).map(([k, v]) => `${k}: ${v}`).join(' · ') : '';
    return (
        <li className="flex items-center gap-4 py-4">
            <div className={`p-2 rounded-full ${item.action === 'login' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'}`}>
                <ShieldIcon />
            </div>
            <div className="flex-grow">
                <p className="font-semibold text-knokspack-dark">{ACTION_LABELS[item.action] || item.action}</p>
                <p className="text-sm text-knokspack-gray">{details}</p>
            </div>
            <p className="text-sm text-gray-400 whitespace-nowrap">{fmtDate(item.created_at)}</p>
        </li>
    );
};


const DashboardPage: React.FC = () => {
    const { user } = useContext(UserContext);
    const [isScanning, setIsScanning] = useState(false);
    const [isActivityModalOpen, setIsActivityModalOpen] = useState(false);
    const [overview, setOverview] = useState<Overview | null>(null);
    const [error, setError] = useState('');
    const [scan, setScan] = useState<ScanResult | null>(null);

    const load = () => apiFetch<Overview>('overview').then(setOverview).catch((e: Error) => setError(e.message));
    useEffect(() => { if (wpData()) load(); }, []);

    const handleScan = async () => {
        if (isScanning || overview?.security.active !== true) return;
        setIsScanning(true);
        setError('');
        try {
            setScan(await apiFetch<ScanResult>('scan', {}));
            await load();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Scan failed');
        } finally {
            setIsScanning(false);
        }
    };

    const sec = overview?.security;
    const securityValue = sec ? scanStatus(sec) : error ? 'Unavailable' : '…';
    const lastBackup = overview?.backups.find(b => b.status === 'completed');
    const n = (v: number | null | undefined) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v.toLocaleString() : 'Unavailable';

    return (
        <div className="py-20 md:py-24 bg-knokspack-light-gray">
            <div className="container mx-auto px-4 sm:px-6 lg:px-8">
                <div className="mb-12">
                    <h1 className="text-4xl md:text-5xl font-extrabold text-knokspack-dark">
                        Welcome back{user?.name ? `, ${user.name.split(' ')[0]}` : ''}!
                    </h1>
                    <p className="mt-2 text-lg text-knokspack-gray">
                        Here's what's happening with your site today.
                    </p>
                </div>
                
                {/* Overview Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-6 mb-12">
                    <OverviewCard title="Security" value={securityValue} link="/security" icon={<ShieldIcon />} />
                    <OverviewCard title="Blocked IPs" value={sec?.active === true ? String(sec.blockedIps) : '—'} link="/security" icon={<ShieldIcon />} />
                    <OverviewCard title="Recorded views (30 d)" value={overview ? (overview.stats.source === 'knokspack_analytics' ? n(overview.stats.views30) : 'Unavailable') : '…'} link="/analytics" icon={<ChartBarIcon />} />
                    <OverviewCard title="Visitor-days (30 d)" value={overview ? n(overview.stats.visitorDays30) : '…'} link="/analytics" icon={<ChartBarIcon />} />
                    <OverviewCard title="Completed backup (latest 5 records)" value={!overview ? '…' : overview.backupHistoryAvailable !== true ? 'Unavailable' : lastBackup ? lastBackup.created_at.slice(0, 10) : 'None in recent records'} link="/backup" icon={<ArchiveBoxIcon />} />
                    <OverviewCard title="AI assistant" value={!overview ? '…' : overview.ai.configured ? 'Configured' : 'Set up'} link="/ai-assistant" icon={<ZapIcon />} />
                    <OverviewCard title="Search" value="REST" link="/search" icon={<SearchIcon />} />
                </div>
                {error && <p role="alert" className="mb-8 rounded-lg bg-red-50 p-4 text-red-800">{error}</p>}
                {sec && sec.active !== true && <p role="status" className="mb-8 rounded-lg bg-amber-50 p-4 text-amber-900">{sec.active === false ? 'The security module is not active.' : 'The server has not reported its security module status.'} Scan is unavailable until the backend confirms the module is active.</p>}
                {overview && !overview.ai.configured && wpData() && (
                    <p className="mb-8 rounded-lg bg-yellow-50 p-4 text-yellow-900">
                        {String(overview.ai.provider) === 'jarlhalla' ? 'The Jarlhalla Local AI integration is unavailable. Check that it is active.' : overview.ai.provider === 'openai' ? 'The OpenAI-compatible AI assistant needs a base URL and, if required by the server, an API key.' : 'The AI assistant needs provider configuration.'} <a className="underline" href={wpData()!.settingsUrl}>Open Knokspack settings</a>.
                    </p>
                )}
                {scan && (
                    <div role="status" className="mb-8 rounded-lg bg-white p-4 shadow-md">
                        <p className="font-semibold">Scan finished {fmtDate(scan.time)}: {scan.malware.length} signature hit(s), {scan.changed.length} changed since last scan.</p>
                        {scan.malware.length > 0 && <ul className="mt-2 list-disc pl-6 text-sm text-red-800">{scan.malware.slice(0, 20).map(f => <li key={f}>{f}</li>)}</ul>}
                    </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
                    {/* Quick Actions */}
                    <div className="lg:col-span-1">
                        <h2 className="text-2xl font-bold text-knokspack-dark mb-4">Quick Actions</h2>
                        <div className="space-y-4">
                            <QuickActionButton href="/operations">Operations Center</QuickActionButton>
                            <QuickActionButton href="/integrations">Automation Hub</QuickActionButton>
                            <QuickActionButton href="/ai-assistant">Create New Post</QuickActionButton>
                            <QuickActionButton onClick={handleScan} disabled={isScanning || sec?.active !== true}>
                                {isScanning ? 'Scanning...' : 'Scan Site Now'}
                            </QuickActionButton>
                            {wpData() && <a href={wpData()!.settingsUrl} className={quickActionClasses}>Settings</a>}
                        </div>
                    </div>

                     {/* Recent Activity */}
                    <div className="lg:col-span-2">
                        <h2 className="text-2xl font-bold text-knokspack-dark mb-4">Recent Activity</h2>
                        <div className="bg-white rounded-lg shadow-md">
                            <ul className="divide-y divide-gray-200 px-6">
                                {overview?.activity.length === 0 && <li className="py-6 text-knokspack-gray">No recent events were returned by the server.</li>}
                                {overview?.activity.slice(0, 5).map((item, i) => (
                                    <ActivityItem key={i} item={item} />
                                ))}
                            </ul>
                            <div className="p-4 text-center border-t border-gray-100">
                                <Button variant="secondary" disabled={!overview} onClick={() => setIsActivityModalOpen(true)}>View Recent Activity</Button>
                            </div>
                        </div>
                    </div>
                </div>

            </div>
             <Modal isOpen={isActivityModalOpen} onClose={() => setIsActivityModalOpen(false)} title="Recent Activity (up to 10 records)">
                <div className="bg-white rounded-lg">
                    <ul className="divide-y divide-gray-200 -mt-6 -mx-6">
                        {overview?.activity.map((item, i) => (
                            <ActivityItem key={i} item={item} />
                        ))}
                    </ul>
                </div>
            </Modal>
        </div>
    );
};

export default DashboardPage;