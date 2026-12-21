import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Send } from 'lucide-react';
import mascot from '../../assets/chatbot-mascot.jpg';

export const CHATBOT_STATIC_REPLY = 'I am not a feature right now, please check back';

type ChatMessage = { id: number; role: 'user' | 'bot'; text: string };

export function ChatbotPage() {
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const nextId = useRef(1);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const canSend = draft.trim().length > 0;

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages]);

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

  return (
    <>
      <Link className="back-link" to="/"><ArrowLeft size={17} /> All tools</Link>
      <header className="counter-heading">
        <div className="tool-icon chatbot-heading-icon"><img src={mascot} alt="" /></div>
        <div>
          <p className="eyebrow">HELP</p>
          <h1>Chatbot</h1>
        </div>
        <span className="badge">Placeholder</span>
      </header>
      <p className="subtitle">Type a message and send it. The chatbot answers every message the same way for now.</p>
      <section className="chatbot-panel" aria-label="Chatbot conversation">
        <div className="chatbot-header">
          <img className="chatbot-avatar" src={mascot} alt="" />
          <div>
            <strong>Schwalbe Chatbot</strong>
            <p>Ask anything. Replies are a placeholder until the assistant is ready.</p>
          </div>
        </div>
        <div className="chatbot-log" ref={logRef} role="log" aria-live="polite" aria-relevant="additions" aria-label="Chat messages">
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
    </>
  );
}
