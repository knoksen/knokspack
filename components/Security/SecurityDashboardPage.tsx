import React, { useEffect, useState } from 'react';
import Button from '../Button';
import { FirewallIcon, LoginIcon, ActivityLogIcon, ScanIcon, Cog6ToothIcon } from '../../constants';
import { apiFetch, wpData, scanStatus, type Overview } from '../../services/wpApi';

type Card = {
    icon: React.ReactNode;
    title: string;
    statusText: string;
    statusColor: 'green' | 'yellow' | 'red';
    description: string;
    buttonText?: string;
    link?: string;
};

const SecurityCard: React.FC<Card> = ({ icon, title, statusText, statusColor, description, buttonText, link }) => {
    const color = { green: 'bg-green-500', yellow: 'bg-yellow-500', red: 'bg-red-500' }[statusColor];
    return (
        <section className="bg-white p-6 rounded-lg shadow-md flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-3">
                    <div className="text-knokspack-primary" aria-hidden="true">{icon}</div>
                    <h2 className="text-lg font-semibold text-knokspack-dark">{title}</h2>
                </div>
                <div className="flex items-center gap-2 text-sm">
                    <span aria-hidden="true" className={`w-3 h-3 rounded-full ${color}`} />
                    <span className="font-medium text-gray-700">{statusText}</span>
                </div>
            </div>
            <p className="text-base text-knokspack-gray flex-grow">{description}</p>
            {link && buttonText && <div className="mt-6"><Button href={link} variant="secondary" fullWidth>{buttonText}</Button></div>}
        </section>
    );
};

const SecurityDashboardPage: React.FC = () => {
    const [overview, setOverview] = useState<Overview | null>(null);
    const [error, setError] = useState('');
    const settings = wpData()?.settingsUrl;

    useEffect(() => {
        if (!wpData()) return;
        let mounted = true;
        apiFetch<Overview>('overview')
            .then(data => { if (mounted) setOverview(data); })
            .catch((e: unknown) => { if (mounted) setError(e instanceof Error ? e.message : 'Security status unavailable.'); });
        return () => { mounted = false; };
    }, []);

    const sec = overview?.security;
    const active = sec?.active === true;
    const moduleStatus = sec?.active === false ? 'Module inactive' : 'Status unknown';
    const flagText = (value: boolean | null | undefined) => active && typeof value === 'boolean' ? (value ? 'Enabled' : 'Disabled') : moduleStatus;
    const flagColor = (value: boolean | null | undefined): Card['statusColor'] => active && value === true ? 'green' : active && value === false ? 'red' : 'yellow';

    const yesNo = (value: boolean | undefined) => value === true ? 'yes' : value === false ? 'no' : 'unknown';
    const securityModules: Card[] = [
        {
            icon: <ScanIcon />,
            title: 'Signature Scanner',
            statusText: sec ? scanStatus(sec) : 'Status unknown',
            statusColor: active && !!sec?.lastScan && sec.malware > 0 ? 'red' : 'yellow',
            description: active && sec?.lastScan
                ? `Last recorded scan: ${new Date(sec.lastScan).toLocaleString()}. ${sec.changed} changed file(s). Signature results are not proof that a site is free from malware.`
                : 'No verified current scan result. The scanner checks selected PHP files for known patterns.',
            buttonText: 'Open live dashboard',
            link: '#/dashboard',
        },
        {
            icon: <FirewallIcon />,
            title: 'Basic Firewall',
            statusText: flagText(sec?.firewallEnabled),
            statusColor: flagColor(sec?.firewallEnabled),
            description: 'Effective configuration for the built-in request-pattern filter; this does not verify threat detection.',
            buttonText: 'Manage settings',
            link: settings,
        },
        {
            icon: <LoginIcon />,
            title: 'Brute Force Protection',
            statusText: flagText(sec?.bruteForceEnabled),
            statusColor: flagColor(sec?.bruteForceEnabled),
            description: active && sec ? `${sec.blockedIps} active IP lockout(s) recorded by Knokspack.` : 'Current lockout status cannot be verified.',
            buttonText: 'Manage settings',
            link: settings,
        },
        {
            icon: <ActivityLogIcon />,
            title: 'General Activity Logging',
            statusText: flagText(sec?.activityLogEnabled),
            statusColor: flagColor(sec?.activityLogEnabled),
            description: active && overview ? `${overview.activity.length} recent event(s) returned by the dashboard (up to 10).` : 'Live activity is not verified.',
            buttonText: 'View recent activity',
            link: '#/dashboard',
        },
        {
            icon: <Cog6ToothIcon />,
            title: 'Security Module',
            statusText: active ? 'Loaded' : moduleStatus,
            statusColor: active ? 'green' : sec?.active === false ? 'red' : 'yellow',
            description: sec ? `Registry lists module: ${yesNo(sec.moduleListed)}. File readable: ${yesNo(sec.fileReadable)}. Class loaded: ${yesNo(sec.classLoaded)}. Initialized instance: ${yesNo(sec.active)}.` : 'Runtime diagnostics have not been received.',
            buttonText: 'Open WordPress settings',
            link: settings,
        },
    ];

    return (
        <div className="py-12 md:py-16 bg-knokspack-light-gray">
            <div className="container mx-auto px-4 sm:px-6 lg:px-8">
                <div className="mb-8">
                    <h1 className="text-4xl font-extrabold text-knokspack-dark">Security Dashboard</h1>
                    <p className="mt-3 text-lg text-knokspack-gray">Observed WordPress module status and recorded scan results, not a guarantee of security.</p>
                </div>
                {!settings && <p role="status" className="mb-6 rounded-lg bg-amber-50 p-4 text-amber-900">Open Knokspack from WordPress to retrieve live security status.</p>}
                {settings && !overview && !error && <p role="status" className="mb-6">Loading security status…</p>}
                {error && <p role="alert" className="mb-6 rounded-lg bg-red-50 p-4 text-red-800">{error}</p>}
                {sec && !active && <p role="status" className="mb-6 rounded-lg bg-amber-50 p-4 text-amber-900">{moduleStatus}. The current server cannot verify that Knokspack security is running.</p>}
                <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
                    {securityModules.map(module => <SecurityCard key={module.title} {...module} />)}
                </div>
            </div>
        </div>
    );
};

export default SecurityDashboardPage;
