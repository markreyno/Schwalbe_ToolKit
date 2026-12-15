import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Forklift, Search, X } from 'lucide-react';
import { api } from '../api';
import { ToolCard } from '../components/ToolCard';
import supersign from '../assets/schwalbe-supersign.png';
import type { Announcement, SessionProfile, Tool, Workspace } from '../types';
import { isWebHubTool } from '../webTools';

function BannerHeading({ text }: { text: string }) {
  const lines = text.split('\n');
  return (
    <h2>
      {lines.map((line, index) => (
        <span key={index}>
          {index > 0 && <br />}
          {line}
        </span>
      ))}
    </h2>
  );
}

export function ToolHub() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const workspace = useQuery({ queryKey: ['workspace'], queryFn: () => api<Workspace>('/api/workspace') });
  const session = useQuery({ queryKey: ['session'], queryFn: () => api<SessionProfile>('/api/session'), retry: false });
  const tools = useQuery({ queryKey: ['tools', session.data?.role], queryFn: () => api<Tool[]>('/api/tools'), enabled: Boolean(session.data) });
  const announcements = useQuery({ queryKey: ['announcements'], queryFn: () => api<Announcement[]>('/api/announcements') });
  const announce = useMutation({
    mutationFn: () => api<Announcement>('/api/announcements', { method: 'POST', body: JSON.stringify({ kind: 'demo' }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['announcements'] })
  });
  const dismiss = useMutation({
    mutationFn: (id: string) => api<void>(`/api/announcements/${id}/dismiss`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['announcements'] })
  });

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.key === '/' && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLTextAreaElement)) {
        event.preventDefault();
        searchInput.current?.focus();
      }
    };
    window.addEventListener('keydown', focusSearch);
    return () => window.removeEventListener('keydown', focusSearch);
  }, []);

  if (workspace.isPending || tools.isPending) {
    return <p className="status-line" role="status">Loading tools…</p>;
  }
  if (workspace.isError || tools.isError) {
    return (
      <div className="error-panel" role="alert">
        <div>
          <strong>The tool catalog could not be loaded.</strong>
          <p>The workspace database did not answer. Check that the API is running, then try again.</p>
          <button type="button" onClick={() => { void workspace.refetch(); void tools.refetch(); }}>Try again</button>
        </div>
      </div>
    );
  }

  const query = search.toLowerCase().trim();
  const hubTools = tools.data.filter(tool => isWebHubTool(tool.id));
  const filtered = hubTools.filter(tool => `${tool.name} ${tool.description} ${tool.category}`.toLowerCase().includes(query));
  const available = hubTools.filter(tool => tool.available).length;
  const announcement = announcements.data?.[0];
  const copy = workspace.data;

  return (
    <>
      <header className="page-heading">
        <div>
          <p className="eyebrow">{copy.eyebrow}</p>
          <h1>{copy.heading}</h1>
          <p className="subtitle">{copy.subtitle}</p>
        </div>
        <button type="button" className="water-test-notification" disabled={announce.isPending} onClick={() => announce.mutate()}>
          <Bell size={17} /> Test notification
        </button>
      </header>
      {announce.isError && <p className="update-error" role="alert">The test notification could not be saved.</p>}
      {announcement && (
        <div key={announcement.id} className="water-alert water-demo-alert" role="alert" aria-live="assertive" aria-atomic="true">
          <Forklift size={20} />
          <div>
            <span className="water-demo-tag">{announcement.tag}</span>
            <strong>{announcement.title}</strong>
            <p>{announcement.subject}</p>
            <p>{announcement.detail}</p>
          </div>
          <button type="button" aria-label="Dismiss test notification" onClick={() => dismiss.mutate(announcement.id)}>
            <X size={18} />
          </button>
        </div>
      )}
      <section className="welcome-banner">
        <div>
          <span className="banner-tag"><span /> {copy.bannerTag}</span>
          <BannerHeading text={copy.bannerHeading} />
          <p>{copy.bannerBody}</p>
        </div>
        <div className="banner-art" aria-hidden="true"><img src={supersign} alt="" /></div>
      </section>
      <section className="tool-section" aria-labelledby="tools-heading">
        <div className="section-toolbar">
          <div className="section-title">
            <h2 id="tools-heading">Your tools</h2>
            <span className="count-badge">{available} available</span>
          </div>
          <label className="search">
            <Search size={17} />
            <input ref={searchInput} aria-label="Search tools" placeholder="Find a tool…" value={search} onChange={event => setSearch(event.target.value)} />
            <kbd>/</kbd>
          </label>
        </div>
        <div className="tool-grid">{filtered.map(tool => <ToolCard key={tool.id} tool={tool} />)}</div>
        {filtered.length === 0 && (
          <div className="empty-state">
            <Search size={25} />
            <h3>No tools found</h3>
            <p>Try a different name or function.</p>
            <button className="text-button" type="button" onClick={() => setSearch('')}>Clear search</button>
          </div>
        )}
      </section>
      <div className="workspace-note">
        <span className="note-symbol">+</span>
        <div>
          <strong>{copy.noteTitle}</strong>
          <p>{copy.noteBody}</p>
        </div>
      </div>
    </>
  );
}
