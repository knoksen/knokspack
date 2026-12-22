import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import JarlhallaAIPage from '../JarlhallaAI/JarlhallaAIPage';
import { checkLocalOllama, getJarlhallaAiHealth, streamJarlhallaAi, supportsOllamaCheck } from '../../services/jarlhallaAiService';

jest.mock('../../services/jarlhallaAiService', () => ({
    checkLocalOllama: jest.fn(), getJarlhallaAiHealth: jest.fn(),
    streamJarlhallaAi: jest.fn(), supportsOllamaCheck: jest.fn(),
}));
const health = getJarlhallaAiHealth as jest.Mock;
const probe = checkLocalOllama as jest.Mock;
const chat = streamJarlhallaAi as jest.Mock;
const supported = supportsOllamaCheck as jest.Mock;
const config = () => ({
    status: 'ok', provider: 'openai', model: 'fixture-cloud',
    providers: {
        openai: { configured: true, model: 'fixture-cloud' },
        anthropic: { configured: false, model: 'fixture-claude' },
        ollama: { configured: true, model: 'fixture-local' },
    },
});
const observed = {
    schemaVersion: 1, provider: 'ollama', scope: 'model-list', status: 'model_available',
    checkedAt: '2026-12-22T03:00:00Z', elapsedMs: 23, generationTested: false,
};

beforeEach(() => {
    jest.resetAllMocks();
    health.mockResolvedValue(config());
    probe.mockResolvedValue(observed);
    supported.mockReturnValue(true);
    chat.mockImplementation(async function* () { yield 'fixture-output'; });
});

test('local provider stays selected despite backend cloud default; no automatic probe or generation', async () => {
    render(<JarlhallaAIPage />);
    await screen.findByText('fixture-local', { exact: true });
    expect(screen.getByLabelText('AI provider')).toHaveValue('ollama');
    expect(probe).not.toHaveBeenCalled();
    expect(chat).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'fixture-prompt' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run with Ollama' }));
    expect(await screen.findByText('fixture-output')).toBeInTheDocument();
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ provider: 'ollama' }));
});

test('unknown configuration prevents sending even with prompt; cloud must be selected explicitly', async () => {
    health.mockRejectedValueOnce(new Error('fixture-private'));
    render(<JarlhallaAIPage />);
    await screen.findByText('Configuration unknown');
    fireEvent.change(screen.getByLabelText('Prompt'), { target: { value: 'fixture-prompt' } });
    expect(screen.getByRole('button', { name: 'Run with Ollama' })).toBeDisabled();
    expect(chat).not.toHaveBeenCalled();
    expect(screen.queryByText('fixture-private')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh configuration' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Run with Ollama' })).toBeEnabled());
    expect(screen.getByLabelText('AI provider')).toHaveValue('ollama');
    fireEvent.change(screen.getByLabelText('AI provider'), { target: { value: 'openai' } });
    fireEvent.click(screen.getByRole('button', { name: 'Run with OpenAI' }));
    await screen.findByText('fixture-output');
    expect(chat).toHaveBeenCalledWith(expect.objectContaining({ provider: 'openai' }));
});

test('manual catalogue check exposes observation time and non-inference limitation; failed repeat clears result', async () => {
    probe.mockResolvedValueOnce(observed).mockRejectedValueOnce(new Error('fixture-private'));
    render(<JarlhallaAIPage />);
    await screen.findByText('fixture-local', { exact: true });
    const button = screen.getByRole('button', { name: 'Check local model' });
    expect(probe).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(await screen.findByText('Model advertised')).toBeInTheDocument();
    expect(screen.getByText(/Text generation was not tested/)).toBeInTheDocument();
    expect(screen.getByText('23 ms')).toBeInTheDocument();
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be verified');
    expect(screen.queryByText('Model advertised')).not.toBeInTheDocument();
    expect(screen.queryByText('fixture-private')).not.toBeInTheDocument();
    expect(chat).not.toHaveBeenCalled();
});

test('native workspace does not guess another probe route', async () => {
    supported.mockReturnValue(false);
    render(<JarlhallaAIPage />);
    await screen.findByText('fixture-local', { exact: true });
    expect(screen.getByRole('button', { name: 'Check local model' })).toBeDisabled();
    expect(probe).not.toHaveBeenCalled();
});
