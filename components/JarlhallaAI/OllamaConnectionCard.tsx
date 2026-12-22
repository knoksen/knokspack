import React, { useEffect, useRef, useState } from 'react';
import { checkLocalOllama, supportsOllamaCheck, type OllamaCheck, type OllamaCheckState } from '../../services/jarlhallaAiService';
import Button from '../Button';

const statusCopy: Record<OllamaCheckState, { label: string; message: string }> = {
    model_available: { label: 'Model advertised', message: 'The configured loopback service responded and listed the selected server model. Text generation was not tested.' },
    model_missing: { label: 'Model not listed', message: 'The model catalogue responded, but the configured model ID was not present. Review the installed model and server configuration.' },
    unsupported_configuration: { label: 'Configuration not supported', message: 'This check requires a configured loopback /v1 endpoint (direct or SSH-forwarded) and a model ID. No request was sent.' },
    upstream_rejected: { label: 'Request rejected', message: 'The local service did not return HTTP 200 for its model catalogue. Check its configuration.' },
    invalid_response: { label: 'Invalid response', message: 'The local service did not return a supported model catalogue.' },
    response_too_large: { label: 'Response too large', message: 'The model catalogue exceeded the diagnostic size limit.' },
    timeout: { label: 'Timed out', message: 'The local check did not finish within its deadline. Review Ollama and the tunnel.' },
    network_error: { label: 'Connection unavailable', message: 'The server could not complete the loopback request. Check Ollama and the SSH tunnel if used.' },
};

const OllamaConnectionCard: React.FC = () => {
    const [result, setResult] = useState<OllamaCheck | null>(null);
    const [running, setRunning] = useState(false);
    const [error, setError] = useState('');
    const active = useRef<AbortController | null>(null);
    useEffect(() => () => { active.current?.abort(); active.current = null; }, []);

    const check = async () => {
        if (active.current) return;
        const controller = new AbortController();
        active.current = controller;
        setResult(null);
        setError('');
        setRunning(true);
        const timeout = window.setTimeout(() => controller.abort(), 8000);
        try {
            const data = await checkLocalOllama(controller.signal);
            if (active.current === controller && !controller.signal.aborted) setResult(data);
        } catch {
            if (active.current === controller) {
                setError(controller.signal.aborted ? 'The check timed out. Try again.' : 'The local check could not be verified. Check the authenticated backend and deployed version.');
            }
        } finally {
            window.clearTimeout(timeout);
            if (active.current === controller) { active.current = null; setRunning(false); }
        }
    };
    const supported = supportsOllamaCheck();
    return (
        <section className="bg-white rounded-xl shadow-sm border border-gray-200 p-5 sm:p-6 mb-8" aria-labelledby="ollama-connection-heading">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                    <h2 id="ollama-connection-heading" className="text-xl font-bold text-knokspack-dark">Local AI connection</h2>
                    <p className="mt-2 text-sm text-knokspack-gray">Manually check whether the configured loopback service lists its selected model. No prompt, text generation, cloud fallback or model installation.</p>
                </div>
                <Button variant="secondary" disabled={running || !supported} onClick={check}>{running ? 'Checking…' : 'Check local model'}</Button>
            </div>
            {!supported ? <p className="mt-4 text-sm text-knokspack-gray">This check is available through the standard authenticated admin AI API, not the separate native workspace.</p>
                : error ? <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-900">{error}</p>
                : result ? (
                    <div role="status" className="mt-4 rounded-lg border border-gray-200 p-4">
                        <span className={`inline-flex rounded-md px-2.5 py-1 text-sm font-semibold ${result.status === 'model_available' ? 'bg-green-100 text-green-900' : 'bg-amber-100 text-amber-900'}`}>{statusCopy[result.status].label}</span>
                        <p className="mt-2 text-sm">{statusCopy[result.status].message}</p>
                        <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-knokspack-gray">
                            <div className="flex gap-1"><dt>Observed:</dt><dd>{new Date(result.checkedAt).toLocaleString()}</dd></div>
                            <div className="flex gap-1"><dt>Check time:</dt><dd>{result.elapsedMs} ms</dd></div>
                        </dl>
                    </div>
                ) : <p role="status" className="mt-4 text-sm text-knokspack-gray">{running ? 'Reading the model catalogue…' : 'Not checked in this session.'}</p>}
        </section>
    );
};

export default OllamaConnectionCard;
