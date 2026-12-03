import React, {useEffect, useRef, useState} from 'react';
import styles from './style.css';

const id = 'com.elevatorrobot.channel-boards';
const openEvent = `${id}:open`;

async function request(channelID, action, signal) {
    const response = await fetch(`${window.basename || ''}/plugins/${id}/api/boards/${channelID}`, {
        method: action ? 'POST' : 'GET',
        credentials: 'same-origin',
        headers: {'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest'},
        body: action ? JSON.stringify(action) : undefined,
        signal,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Board request failed');
    return result;
}

function Boards() {
    const [channelID, setChannelID] = useState('');
    const [board, setBoard] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [draft, setDraft] = useState(null);
    const [listDraft, setListDraft] = useState(null);
    const [confirmation, setConfirmation] = useState(null);
    const [status, setStatus] = useState('');
    const dialog = useRef(null);
    const editor = useRef(null);
    const opener = useRef(null);
    const inFlight = useRef(false);
    const currentChannel = useRef('');
    currentChannel.current = channelID;

    function close() {
        if (inFlight.current) return;
        setChannelID(''); setBoard(null); setDraft(null); setListDraft(null); setConfirmation(null);
        opener.current?.focus();
    }

    useEffect(() => {
        function open(event) {
            if (inFlight.current) return;
            opener.current = document.activeElement;
            const {channelID: target, post} = event.detail;
            setError(''); setStatus(''); setConfirmation(null); setListDraft(null);
            setChannelID(target);
            setDraft(post ? {
                title: post.message.split('\n')[0].slice(0, 300),
                description: `${post.message}\n\nSource: ${window.location.origin}${window.basename || ''}/_redirect/pl/${post.id}`,
                list_id: '',
            } : null);
        }
        window.addEventListener(openEvent, open);
        return () => window.removeEventListener(openEvent, open);
    }, []);

    useEffect(() => {
        if (!channelID) return undefined;
        const controller = new AbortController();
        setBoard(null);
        setBusy(true);
        dialog.current?.focus();
        request(channelID, undefined, controller.signal).then(setBoard).catch((e) => {
            if (!controller.signal.aborted) setError(e.message);
        }).finally(() => {
            if (!controller.signal.aborted) setBusy(false);
        });
        return () => controller.abort();
    }, [channelID]);

    useEffect(() => {
        if (!channelID) return undefined;
        const escape = (event) => {
            if (event.key === 'Escape') { event.stopPropagation(); close(); }
        };
        window.addEventListener('keydown', escape);
        return () => window.removeEventListener('keydown', escape);
    }, [channelID]);

    useEffect(() => {
        if ((draft || listDraft) && board) editor.current?.focus();
    }, [Boolean(draft), Boolean(listDraft), Boolean(board)]);

    async function refresh() {
        if (inFlight.current) return;
        inFlight.current = true;
        setBusy(true); setError('');
        try {
            const updated = await request(channelID);
            if (currentChannel.current === channelID) setBoard(updated);
        } catch (e) { setError(e.message); }
        finally { inFlight.current = false; setBusy(false); }
    }

    async function mutate(action, onSuccess = () => {}) {
        if (inFlight.current || !board?.can_edit) return;
        inFlight.current = true;
        setBusy(true); setError(''); setStatus('');
        try {
            const updated = await request(channelID, {...action, version: board.version});
            setBoard(updated); onSuccess(); setStatus('Saved');
        } catch (e) { setError(e.message); }
        finally { inFlight.current = false; setBusy(false); }
    }

    function trapFocus(event) {
        if (event.key !== 'Tab') return;
        const elements = [...dialog.current.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href]')];
        const first = elements[0], last = elements[elements.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
            event.preventDefault(); last?.focus();
        } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) {
            event.preventDefault(); first?.focus();
        }
    }

    if (!channelID) return null;
    const editable = board?.can_edit && !busy;
    return <div className='cb-overlay'>
        <section className='cb-dialog' role='dialog' aria-modal='true' aria-labelledby='cb-title' ref={dialog} tabIndex={-1} onKeyDown={trapFocus}>
            <header>
                <div><span className='cb-eyebrow'>CHANNEL BOARDS</span><h2 id='cb-title'>{board?.name || 'Channel board'}</h2></div>
                <span className='cb-hint'>Shared with this channel · stored in Mattermost</span>
                <button aria-label='Close board' disabled={busy} onClick={close}>✕</button>
            </header>
            <nav aria-label='Board controls'>
                <button disabled={busy} onClick={refresh}>Refresh</button>
                <button disabled={!editable} onClick={() => {setListDraft({title: ''}); setDraft(null);}}>+ Add list</button>
                <span>{board?.cards.length || 0} {board?.cards.length === 1 ? 'card' : 'cards'}</span>
                {board && !board.can_edit && <span>Read-only</span>}
                <span className='cb-status' role='status'>{busy ? 'Loading…' : status}</span>
            </nav>
            {error && <div role='alert' className='cb-error'>{error}</div>}
            {listDraft && <form className='cb-editor' onSubmit={(e) => {e.preventDefault(); mutate({
                kind: listDraft.id ? 'rename_list' : 'add_list', list_id: listDraft.id || '', title: listDraft.title,
            }, () => {setListDraft(null); dialog.current?.focus();});}}>
                <h3>{listDraft.id ? 'Rename list' : 'New list'}</h3>
                <label>List name<input ref={editor} required maxLength={100} disabled={!editable} value={listDraft.title} onChange={(e) => setListDraft({...listDraft, title: e.target.value})}/></label>
                <div className='cb-actions'><button disabled={!editable}>Save list</button><button type='button' disabled={busy} onClick={() => {setListDraft(null); dialog.current?.focus();}}>Cancel</button></div>
            </form>}
            {draft && board && <form className='cb-editor' onSubmit={(e) => {
                e.preventDefault();
                mutate({kind: draft.id ? 'edit_card' : 'add_card', id: draft.id || '', title: draft.title,
                    description: draft.description, list_id: draft.list_id || board.lists[0]?.id},
                () => {setDraft(null); dialog.current?.focus();});
            }}>
                <h3>{draft.id ? 'Edit card' : 'New card'}</h3>
                <label>Title<input ref={editor} required maxLength={300} disabled={!editable} value={draft.title} onChange={(e) => setDraft({...draft, title: e.target.value})}/></label>
                <div className='cb-field'><label htmlFor='cb-description'>Description</label><textarea id='cb-description' maxLength={12000} disabled={!editable} value={draft.description} onChange={(e) => setDraft({...draft, description: e.target.value})}/></div>
                <label>List<select disabled={!editable} value={draft.list_id || board.lists[0]?.id} onChange={(e) => setDraft({...draft, list_id: e.target.value})}>{board.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
                <div className='cb-actions'>
                    <button disabled={!editable}>Save card</button>
                    <button type='button' disabled={busy} onClick={() => {setDraft(null); dialog.current?.focus();}}>Cancel</button>
                    {draft.id && <button className='cb-danger' type='button' disabled={!editable} onClick={() => setConfirmation({kind: 'delete_card', id: draft.id, title: draft.title})}>Delete card</button>}
                </div>
            </form>}
            {confirmation && <div className='cb-confirm' role='alert'>
                <p>Delete “{confirmation.title}”? This cannot be undone.</p>
                <button disabled={!editable} onClick={() => mutate({kind: confirmation.kind, id: confirmation.id || '', list_id: confirmation.list_id || ''}, () => {
                    setConfirmation(null); setDraft(null); dialog.current?.focus();
                })}>Confirm delete</button>
                <button disabled={busy} onClick={() => setConfirmation(null)}>Keep it</button>
            </div>}
            <div className='cb-columns' aria-busy={busy}>
                {board?.lists.map((list, index) => <section className='cb-list' key={list.id} onDragOver={(e) => {
                    if (editable && e.dataTransfer.types.includes('application/x-channel-board-card')) e.preventDefault();
                }} onDrop={(e) => {
                    e.preventDefault();
                    const cardID = e.dataTransfer.getData('application/x-channel-board-card');
                    const card = board.cards.find((c) => c.id === cardID);
                    if (editable && card && card.list_id !== list.id) mutate({kind: 'move_card', id: card.id, list_id: list.id});
                }}>
                    <div className='cb-list-heading'><span className={`cb-dot cb-dot-${index % 3}`}/><h3>{list.name}</h3><small>{board.cards.filter((c) => c.list_id === list.id).length}</small></div>
                    <div className='cb-list-tools'>
                        <button disabled={!editable} onClick={() => {setListDraft({id: list.id, title: list.name}); setDraft(null);}}>Rename</button>
                        <button disabled={!editable || board.lists.length <= 1 || board.cards.some((c) => c.list_id === list.id)} onClick={() => setConfirmation({kind: 'delete_list', list_id: list.id, title: list.name})}>Delete empty list</button>
                    </div>
                    {board.cards.filter((c) => c.list_id === list.id).map((card) => <button className='cb-card' key={card.id} disabled={busy} draggable={Boolean(editable)} onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-channel-board-card', card.id); e.dataTransfer.effectAllowed = 'move';
                    }} onClick={() => {setDraft({...card}); setListDraft(null);}}>
                        <strong>{card.title}</strong>
                        {card.description && <span>{card.description.slice(0, 120)}</span>}
                        <small>Updated {new Date(card.updated_at).toLocaleDateString()}</small>
                    </button>)}
                    {!board.cards.some((c) => c.list_id === list.id) && <p className='cb-empty'>Drop a card here</p>}
                    <button className='cb-add' disabled={!editable} onClick={() => {setDraft({title: '', description: '', list_id: list.id}); setListDraft(null);}}>+ Add card</button>
                </section>)}
            </div>
            <footer>No external task service · Refresh to see others’ changes</footer>
        </section>
    </div>;
}

class ChannelBoardsPlugin {
    initialize(registry, store) {
        this.style = document.createElement('style');
        this.style.textContent = styles; document.head.appendChild(this.style);
        registry.registerRootComponent(Boards);
        const open = (channelID = store.getState().entities.channels.currentChannelId, post) => {
            if (channelID) window.dispatchEvent(new CustomEvent(openEvent, {detail: {channelID, post}}));
        };
        registry.registerMainMenuAction('Channel Boards', () => open());
        registry.registerChannelHeaderButtonAction(
            <svg width='24' height='24' viewBox='0 0 24 24' fill='none' aria-hidden='true' focusable='false' style={{display: 'block', flexShrink: 0}}>
                <rect x='2.5' y='3.5' width='19' height='17' rx='3' stroke='currentColor' strokeWidth='2.4'/>
                <rect x='6' y='7' width='3' height='9' rx='1' fill='currentColor'/>
                <rect x='10.5' y='7' width='3' height='6' rx='1' fill='currentColor'/>
                <rect x='15' y='7' width='3' height='11' rx='1' fill='currentColor'/>
            </svg>,
            () => open(), 'Channel Boards', 'Open this channel’s board',
        );
        registry.registerPostDropdownMenuAction('Create board card', (postID) => {
            fetch(`${window.basename || ''}/api/v4/posts/${postID}`, {credentials: 'same-origin'})
                .then((r) => {if (!r.ok) throw new Error(); return r.json();})
                .then((post) => open(post.channel_id, post)).catch(() => open());
        });
    }
    uninitialize() { this.style?.remove(); }
}

window.registerPlugin(id, new ChannelBoardsPlugin());
