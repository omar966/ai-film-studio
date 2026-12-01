// Local AI command-line tools, run with the user's own logged-in accounts.
// {prompt} {promptFile} {outfile} {model} are filled in at run time. stdin:true pipes the prompt on stdin.
export const DEFAULT_PROVIDERS = [
  { id: 'claude', name: 'Claude Code', vendor: 'Anthropic', cmd: 'claude', args: ['-p', '--output-format', 'text'], stdin: true, imageMode: 'read', readArgs: ['--allowedTools', 'Read'],
    modelArgs: ['--model', '{model}'], model: '', install: 'npm install -g @anthropic-ai/claude-code', login: 'claude',
    docs: 'https://docs.claude.com/en/docs/claude-code', note: 'Log in once with your Claude account (run "claude" in a terminal).' },
  { id: 'codex', name: 'Codex CLI (ChatGPT)', vendor: 'OpenAI', cmd: 'codex', args: ['exec', '--skip-git-repo-check', '--output-last-message', '{outfile}', '-'], stdin: true, imageMode: 'flag', imageArgs: ['-i', '{image}'],
    modelArgs: ['-m', '{model}'], model: '', install: 'npm install -g @openai/codex', login: 'codex login',
    docs: 'https://github.com/openai/codex', note: 'Sign in with your ChatGPT account ("codex login").' },
  { id: 'gemini', name: 'Gemini CLI', vendor: 'Google', cmd: 'gemini', args: ['-p', 'Follow the instructions provided above exactly. Reply with only the requested output.'], stdin: true, imageMode: 'at',
    modelArgs: ['-m', '{model}'], model: '', install: 'npm install -g @google/gemini-cli', login: 'gemini',
    docs: 'https://github.com/google-gemini/gemini-cli', note: 'Sign in with your Google account on first run.' },
  { id: 'opencode', name: 'OpenCode', vendor: 'SST (any model)', cmd: 'opencode', args: ['run', '{prompt}'], stdin: false,
    modelArgs: ['-m', '{model}'], model: '', install: 'npm install -g opencode-ai', login: 'opencode auth login',
    docs: 'https://opencode.ai', note: 'Works with many providers; pick a model like "anthropic/claude-sonnet-4-5".' },
  { id: 'grok', name: 'Grok CLI', vendor: 'xAI (community CLI)', cmd: 'grok', args: ['--prompt', '{prompt}'], stdin: false,
    modelArgs: ['--model', '{model}'], model: '', install: 'npm install -g @vibe-kit/grok-cli', login: 'grok',
    docs: 'https://github.com/superagent-ai/grok-cli', note: 'Needs your xAI (Grok) API key on first run.' },
  { id: 'qwen', name: 'Qwen Code', vendor: 'Alibaba', cmd: 'qwen', args: ['-p', 'Follow the instructions provided above exactly. Reply with only the requested output.'], stdin: true,
    modelArgs: ['-m', '{model}'], model: '', install: 'npm install -g @qwen-code/qwen-code', login: 'qwen',
    docs: 'https://github.com/QwenLM/qwen-code', note: 'Sign in on first run.' },
  { id: 'cursor', name: 'Cursor Agent', vendor: 'Cursor', cmd: 'cursor-agent', args: ['-p', '--output-format', 'text', '{prompt}'], stdin: false,
    modelArgs: ['--model', '{model}'], model: '', install: 'curl https://cursor.com/install -fsS | bash', login: 'cursor-agent login',
    docs: 'https://cursor.com/cli', note: 'Uses your Cursor subscription.' },
  { id: 'ollama', name: 'Ollama (local models)', vendor: 'Runs offline on your PC', cmd: 'ollama', args: ['run', '{model}'], stdin: true, imageMode: 'none',
    modelArgs: null, model: 'llama3.1', install: '', login: 'ollama pull llama3.1',
    docs: 'https://ollama.com/download', note: 'Free and offline. Install from ollama.com, then pull a model.' },
];

export function mergeProviders(saved = {}) {
  const list = DEFAULT_PROVIDERS.map((p) => ({ ...p, ...(saved[p.id] || {}), id: p.id }));
  for (const [id, p] of Object.entries(saved)) if (!list.find((x) => x.id === id) && p && p.custom) list.push({ ...p, id });
  return list;
}
