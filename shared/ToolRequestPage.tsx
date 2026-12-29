import { useState, type ReactNode } from 'react';
import { Copy, Mail } from 'lucide-react';
import { developerEmail } from './toolRequest';
import './toolRequest.css';

type Props = {
  back: ReactNode;
  openDraft: (subject: string, body: string) => Promise<void>;
};

export function ToolRequestPage({ back, openDraft }: Props) {
  const [status, setStatus] = useState('');
  const [method, setMethod] = useState('Email');
  const [preview, setPreview] = useState('');

  return <>
    {back}
    <header className="page-heading">
      <div>
        <p className="eyebrow">TOOL HUB</p>
        <h1>Request a tool</h1>
        <p className="subtitle">Describe the task and how the developer can reach you with questions.</p>
      </div>
    </header>
    <form className="tool-request freight-panel" onInput={() => { setStatus(''); setPreview(''); }}
      onSubmit={async event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const field = (key: string) => String(data.get(key) || '').trim();
        const subject = 'Tool request: ' + field('title');
        const body = [
          field('problem'),
          'Desired result: ' + field('result'),
          'Requested by: ' + field('name'),
          method + ': ' + field('contact'),
          field('availability') && 'Best time to reach me: ' + field('availability'),
        ].filter(Boolean).join('\n\n');
        if (['title', 'problem', 'result', 'name', 'contact'].some(key => !field(key))) {
          setStatus('Please complete all required fields.');
          return;
        }
        const text = subject + '\n\n' + body;
        if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'copy') {
          try {
            await navigator.clipboard.writeText(text);
            setStatus('Request copied. Paste it into a message to the developer.');
          } catch {
            setPreview(text);
            setStatus('Select and copy the request below.');
          }
          return;
        }
        try {
          await openDraft(subject, body);
          setStatus('Review the draft in your email app. If it did not open, use Copy request.');
        } catch {
          setStatus('Could not open your email app. Use Copy request instead.');
        }
      }}>
      <h2>Tool details</h2>
      <label>Tool name or short title<input name="title" required maxLength={90} placeholder="For example, Shipment checklist" /></label>
      <label>What do you do today?
        <textarea name="problem" required maxLength={500} rows={3} placeholder="Who does this task, how often, and which steps take the most time?" />
      </label>
      <label>What should the tool do?
        <textarea name="result" required maxLength={500} rows={3} placeholder="Describe what you would enter and the result you need." />
      </label>
      <h2>Follow-up</h2>
      <div className="request-fields">
        <label>Your name<input name="name" required autoComplete="name" maxLength={80} /></label>
        <label>Preferred contact method<select value={method} onChange={event => setMethod(event.target.value)}>
          <option>Email</option><option>Phone</option><option>Teams</option>
        </select></label>
        <label>{method === 'Email' ? 'Email address' : method === 'Phone' ? 'Phone number or extension' : 'Teams name or email'}
          <input key={method} name="contact" required maxLength={120} type={method === 'Email' ? 'email' : method === 'Phone' ? 'tel' : 'text'} />
        </label>
        <label>Best time to reach you (optional)<input name="availability" maxLength={90} placeholder="Weekdays before noon" /></label>
      </div>
      <p className="request-recipient">To <strong>{developerEmail}</strong>
        {developerEmail.endsWith('.invalid') && ' · Placeholder only. Replace the address in your draft before sending.'}
      </p>
      <div className="request-actions">
        <button type="submit" value="email"><Mail size={16} />Open email draft</button>
        <button type="submit" value="copy"><Copy size={16} />Copy request</button>
      </div>
      <p role="status">{status}</p>
      {preview && <textarea aria-label="Request to copy" readOnly rows={8} value={preview} onFocus={event => event.target.select()} />}
    </form>
  </>;
}
