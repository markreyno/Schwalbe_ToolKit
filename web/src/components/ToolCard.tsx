import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toolIcon } from '../icons';
import type { Tool } from '../types';

export function ToolCard({ tool }: { tool: Tool }) {
  const Icon = toolIcon(tool.icon);
  return (
    <article className={`tool-card ${tool.available ? 'available' : 'upcoming'}`}>
      <div className="card-top">
        <div className="tool-icon"><Icon size={30} strokeWidth={1.7} /></div>
        <span className={`badge ${tool.available ? 'green' : ''}`}>{tool.available ? 'Available' : 'Coming later'}</span>
      </div>
      <p className="eyebrow card-category">{tool.category}</p>
      <h3>{tool.name}</h3>
      <p className="card-description">{tool.description}</p>
      <div className="card-bottom">
        {tool.available ? (
          <Link to={`/tools/${tool.id}`}>Open tool <ArrowUpRight size={18} /></Link>
        ) : (
          <span>Planned tool <ArrowRight size={17} /></span>
        )}
      </div>
    </article>
  );
}
