/**
 * assistant-panel.js: the "Ask AI" dialog. The user says what they want, copies a prompt into
 * any chat assistant, then pastes the reply back and applies it. Parsing, merging and
 * validation live in core/assistant.js; this file only moves text between the dialog, the
 * clipboard and main.js.
 *
 *   buildPrompt(request) -> string           the prompt for the current figure
 *   applyReply(text)     -> {lines, warnings} throws an Error with a readable message
 *   undo()               -> void             restores the figure from before the last Apply
 */
export function createAssistantPanel({ button, modal, buildPrompt, applyReply, undo }) {
    if (!button || !modal) return null;
    const q = (id) => modal.querySelector('#' + id);
    const request = q('ai-request'), reply = q('ai-reply'), status = q('ai-status');
    const preview = q('ai-prompt-text'), details = q('ai-prompt-details');
    const copyBtn = q('ai-copy'), applyBtn = q('ai-apply'), undoBtn = q('ai-undo');

    // Status: a headline plus an optional list. textContent throughout, because the list echoes
    // text from an assistant's reply.
    function say(kind, headline, items = [], extra = []) {
        status.className = `ai-status ${kind}`;
        status.textContent = headline;
        const list = (lines, cls) => {
            if (!lines.length) return;
            const ul = document.createElement('ul');
            if (cls) ul.className = cls;
            for (const t of lines) { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); }
            status.appendChild(ul);
        };
        list(items);
        list(extra, 'ai-warn');
    }
    const refreshPreview = () => { preview.value = buildPrompt(request.value); };

    function open() {
        modal.hidden = false;
        refreshPreview();
        request.focus();
    }
    function close() { modal.hidden = true; }

    button.addEventListener('click', open);
    q('ai-close')?.addEventListener('click', close);
    modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) close(); });
    request.addEventListener('input', () => { if (details.open) refreshPreview(); });
    details.addEventListener('toggle', () => { if (details.open) refreshPreview(); });

    copyBtn.addEventListener('click', async () => {
        refreshPreview();
        try {
            await navigator.clipboard.writeText(preview.value);
            say('ok', request.value.trim()
                ? 'Prompt copied. Paste it into your AI chat and send it.'
                : 'Prompt copied. Paste it into your AI chat, type what you want at the end, and send it.');
        } catch {
            details.open = true;
            preview.focus();
            preview.select();
            say('warn', 'This browser blocked copying. The prompt is selected below: press Ctrl+C (Cmd+C on a Mac) to copy it.');
        }
    });

    let busy = false;
    async function apply() {
        if (busy) return;
        busy = true; applyBtn.disabled = true;
        try {
            const { lines, warnings } = await applyReply(reply.value);
            undoBtn.disabled = false;
            if (lines.length) say(warnings.length ? 'warn' : 'ok', `Applied ${lines.length === 1 ? '1 change' : 'these changes'}:`, lines, warnings);
            else say('warn', 'The reply matches the figure as it is, so nothing changed.', [], warnings);
        } catch (err) {
            const [head, ...rest] = String(err?.message || err).split('\n');
            say('err', head, rest.map((s) => s.trim()).filter(Boolean));
        } finally {
            busy = false; applyBtn.disabled = false;
        }
    }
    applyBtn.addEventListener('click', apply);
    reply.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); apply(); } });

    undoBtn.addEventListener('click', async () => {
        undoBtn.disabled = true;
        try { await undo(); say('ok', 'Undone: the figure is back to how it was before the last Apply.'); }
        catch (err) { say('err', String(err?.message || err)); }
    });

    return { open, close };
}
