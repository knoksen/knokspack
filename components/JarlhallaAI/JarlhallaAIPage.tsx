import React, { useEffect, useMemo, useState } from 'react';
import OllamaConnectionCard from './OllamaConnectionCard';
import {
  getJarlhallaAiHealth,
  streamJarlhallaAi,
  type JarlhallaAiHealth,
  type JarlhallaAiProvider,
} from '../../services/jarlhallaAiService';

const MODES = [
  ['chat', 'General'],
  ['wordpress', 'WordPress'],
  ['seo', 'SEO'],
  ['operations', 'Operations'],
] as const;

const PROVIDERS: Array<[JarlhallaAiProvider, string]> = [
  ['openai', 'OpenAI'],
  ['anthropic', 'Claude'],
  ['ollama', 'Ollama'],
];

type Mode = (typeof MODES)[number][0];

const JarlhallaAIPage: React.FC = () => {
  const [prompt, setPrompt] = useState('');
  const [output, setOutput] = useState('');
  const [mode, setMode] = useState<Mode>('chat');
  const [provider, setProvider] = useState<JarlhallaAiProvider>('ollama');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [health, setHealth] = useState<JarlhallaAiHealth | null>(null);
  const [healthRefresh, setHealthRefresh] = useState(0);
  const [healthLoading, setHealthLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    setHealth(null);
    setHealthLoading(true);
    getJarlhallaAiHealth(controller.signal)
      .then(result => { if (active) setHealth(result); })
      .catch(() => { if (active) setHealth(null); })
      .finally(() => { window.clearTimeout(timeout); if (active) setHealthLoading(false); });
    return () => { active = false; window.clearTimeout(timeout); controller.abort(); };
  }, [healthRefresh]);

  const statusText = useMemo(() => {
    if (!health) return healthLoading ? 'Checking configuration…' : 'Configuration unknown';
    const selected = health.providers?.[provider];
    if (!selected) return 'Provider not reported';
    return `${provider === 'anthropic' ? 'Claude' : provider} · ${selected.model}${selected.configured ? ' · configured' : ' · not configured'}`;
  }, [health, healthLoading, provider]);

  const providerConfigured = health?.providers?.[provider]?.configured === true;

  const generate = async () => {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || isLoading || !providerConfigured || healthLoading) return;

    setIsLoading(true);
    setError(null);
    setOutput('');

    try {
      for await (const chunk of streamJarlhallaAi({
        prompt: cleanPrompt,
        mode,
        provider,
        tone: 'professional, concise and technically precise',
      })) {
        setOutput((previous) => previous + chunk);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'JarlhallaAI request failed.');
    } finally {
      setIsLoading(false);
    }
  };

  const controlLinkClass = 'px-4 py-2 rounded-md bg-white border border-gray-300 text-knokspack-dark font-medium hover:border-knokspack-primary';

  return (
    <div className="bg-knokspack-light-gray min-h-[calc(100vh-200px)]">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-10 max-w-7xl">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 mb-8">
          <div>
            <p className="text-sm uppercase tracking-widest text-knokspack-primary font-semibold">Jarlhalla Control Plane</p>
            <h1 className="text-4xl font-bold text-knokspack-dark mt-1">JarlhallaAI</h1>
            <p className="text-knokspack-gray mt-2">Private AI workspace with OpenAI, Claude and Ollama for publishing, WordPress, SEO and site operations.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <a href="https://jarlhalla.com/wp-admin/" target="_blank" rel="noreferrer" className={controlLinkClass}>
              WordPress Admin
            </a>
            <a href="https://mail.jarlhalla.com/admin" target="_blank" rel="noreferrer" className={controlLinkClass}>
              Mail Admin
            </a>
            <a href="/stats/awstats/" target="_blank" rel="noreferrer" className={controlLinkClass}>
              AWStats
            </a>
            <a href="/stats/webalizer/" target="_blank" rel="noreferrer" className={controlLinkClass}>
              Webalizer
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
          {PROVIDERS.map(([value, label]) => {
            const providerHealth = health?.providers?.[value];
            const configured = Boolean(providerHealth?.configured);
            return (
              <div key={value} className="bg-white rounded-lg border border-gray-200 px-4 py-3 shadow-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold text-knokspack-dark">{label}</span>
                  <span className={`text-xs px-2 py-1 rounded-full ${configured ? 'bg-blue-100 text-blue-900' : 'bg-amber-100 text-amber-800'}`}>
                    {!providerHealth ? 'Unknown' : configured ? 'Configured' : 'Not configured'}
                  </span>
                </div>
                <p className="text-xs text-knokspack-gray mt-2">{providerHealth?.model || 'Health data unavailable'}</p>
              </div>
            );
          })}
        </div>

        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-knokspack-gray">Configuration is not a connection test. Ollama is selected by default; cloud providers require an explicit selection. Verify the endpoint and data policy before sending private prompts.</p>
          <button type="button" onClick={() => setHealthRefresh(value => value + 1)} disabled={healthLoading || isLoading}
            className="text-sm font-semibold text-knokspack-primary underline underline-offset-2 disabled:opacity-50">Refresh configuration</button>
        </div>
        <OllamaConnectionCard key={healthRefresh} />

        {provider === 'ollama' && (
          <p className="mb-6 text-sm text-knokspack-gray">
            If Ollama runs on a separate PC, keep the approved SSH tunnel and Ollama running. The model-list check does not verify inference.
          </p>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <section className="bg-white rounded-xl shadow-sm border border-gray-200 p-6">
            <div className="flex items-center justify-between gap-3 mb-5">
              <h2 className="text-xl font-bold text-knokspack-dark">Ask JarlhallaAI</h2>
              <span className={`text-xs px-3 py-1 rounded-full ${providerConfigured ? 'bg-blue-100 text-blue-900' : 'bg-amber-100 text-amber-900'}`}>
                {statusText}
              </span>
            </div>

            <label className="block text-sm font-medium text-knokspack-dark mb-2" htmlFor="jarlhalla-provider">
              AI provider
            </label>
            <select
              id="jarlhalla-provider"
              value={provider}
              onChange={(event) => setProvider(event.target.value as JarlhallaAiProvider)}
              disabled={isLoading}
              className="w-full border border-gray-300 rounded-md px-3 py-2 mb-5 bg-white"
            >
              {PROVIDERS.map(([value, label]) => {
                const providerHealth = health?.providers?.[value];
                const suffix = !providerHealth ? ' — unknown' : !providerHealth.configured ? ' — not configured' : '';
                return <option key={value} value={value}>{label}{suffix}</option>;
              })}
            </select>

            <label className="block text-sm font-medium text-knokspack-dark mb-2" htmlFor="jarlhalla-mode">
              Workspace
            </label>
            <select
              id="jarlhalla-mode"
              value={mode}
              onChange={(event) => setMode(event.target.value as Mode)}
              disabled={isLoading}
              className="w-full border border-gray-300 rounded-md px-3 py-2 mb-5 bg-white"
            >
              {MODES.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>

            <label className="block text-sm font-medium text-knokspack-dark mb-2" htmlFor="jarlhalla-prompt">
              Prompt
            </label>
            <textarea
              id="jarlhalla-prompt"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              rows={12}
              disabled={isLoading}
              placeholder="Example: Review the current Jarlhalla publishing plan and propose the three highest-value SEO actions for this week."
              className="w-full border border-gray-300 rounded-md px-4 py-3 focus:ring-knokspack-primary focus:border-knokspack-primary"
            />

            {!providerConfigured && <p role="status" className="mt-3 text-sm text-knokspack-gray">A configured selected provider is required before sending a prompt.</p>}
            {error && (
              <div className="mt-4 bg-red-50 border border-red-200 text-red-800 rounded-md px-4 py-3 text-sm">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={generate}
              disabled={isLoading || healthLoading || !providerConfigured || !prompt.trim()}
              className="mt-5 w-full bg-knokspack-primary text-white font-semibold py-3 px-4 rounded-md hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isLoading ? 'JarlhallaAI is working…' : `Run with ${provider === 'anthropic' ? 'Claude' : provider === 'openai' ? 'OpenAI' : 'Ollama'}`}
            </button>
          </section>

          <section className="bg-knokspack-dark rounded-xl shadow-sm p-6 min-h-[520px] flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-bold text-white">Output</h2>
              {output && (
                <button
                  type="button"
                  onClick={() => navigator.clipboard.writeText(output)}
                  className="text-sm text-knokspack-primary-light hover:text-white"
                >
                  Copy
                </button>
              )}
            </div>
            <pre className="whitespace-pre-wrap break-words text-gray-100 font-sans leading-relaxed overflow-auto flex-1">
              {output || 'JarlhallaAI output will appear here.'}
            </pre>
          </section>
        </div>
      </div>
    </div>
  );
};

export default JarlhallaAIPage;
