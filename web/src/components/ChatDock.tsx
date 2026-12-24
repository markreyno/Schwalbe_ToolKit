import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Send, X } from 'lucide-react';
import mascot from '../assets/chatbot-mascot.jpg';
import { api } from '../api';
import type { SessionProfile } from '../types';

export const CHATBOT_STATIC_REPLY = 'I am not a feature right now, please check back';

type ChatMessage = { id: number; role: 'user' | 'bot'; text: string };

export function ChatDock() {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const nextId = useRef(1);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const canSend = draft.trim().length > 0;
  const session = useQuery({ queryKey: ['session'], queryFn: () => api<SessionProfile>('/api/session'), retry: false });
  const signedIn = Boolean(session.data);
  const wasSignedIn = useRef(false);

  useEffect(() => {
    if (session.isPending) return;
    if (wasSignedIn.current && !signedIn) {
      setOpen(false);
      setDraft('');
      setMessages([]);
      nextId.current = 1;
    }
    wasSignedIn.current = signedIn;
  }, [session.isPending, signedIn]);

  useEffect(() => {
    if (!open) return;
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
    inputRef.current?.focus();
  }, [messages, open]);

  function send(event?: FormEvent) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    const userId = nextId.current++;
    const botId = nextId.current++;
    setMessages(current => [...current, { id: userId, role: 'user', text }, { id: botId, role: 'bot', text: CHATBOT_STATIC_REPLY }]);
    setDraft('');
    inputRef.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  }

  if (!signedIn) return null;

  return (
    <div className="chat-dock">
      {open && (
        <section className="chat-dock-panel" aria-label="Chatbot conversation">
          <div className="chatbot-header">
            <img className="chatbot-avatar" src={mascot} alt="" />
            <div>
              <strong>Schwalbe Chatbot</strong>
              <p>Ask anything. Replies are a placeholder until the assistant is ready.</p>
            </div>
            <button type="button" className="chat-dock-close" aria-label="Close chat" onClick={() => setOpen(false)}><X size={18} /></button>
          </div>
          <div className="chatbot-log" ref={logRef} role="log" aria-live="polite" aria-relevant="additions" aria-label="Conversation">
            {messages.length === 0 ? (
              <div className="chatbot-empty">
                <img src={mascot} alt="" />
                <h2>Start a conversation</h2>
                <p>Send a message and the chatbot will reply.</p>
              </div>
            ) : messages.map(message => (
              <div key={message.id} className={`chatbot-row ${message.role}`}>
                {message.role === 'bot' && <img className="chatbot-avatar" src={mascot} alt="" />}
                <div className="chatbot-bubble">
                  <span className="chatbot-speaker">{message.role === 'bot' ? 'Chatbot' : 'You'}</span>
                  <p>{message.text}</p>
                </div>
              </div>
            ))}
          </div>
          <form className="chatbot-composer" onSubmit={send}>
            <label className="chatbot-label" htmlFor="chatbot-message">Message</label>
            <textarea
              id="chatbot-message"
              ref={inputRef}
              value={draft}
              onChange={event => setDraft(event.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Type a message…"
              rows={2}
              maxLength={2000}
            />
            <button className="chatbot-send" type="submit" disabled={!canSend}><Send size={18} /> Send</button>
          </form>
        </section>
      )}
      {!open && (
        <button type="button" className="chat-dock-launcher" aria-expanded={false} aria-label="Open chat" onClick={() => setOpen(true)}>
          <img src={mascot} alt="" />
          <span>Chat</span>
        </button>
      )}
    </div>
  );
}
