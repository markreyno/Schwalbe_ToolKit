import { Overview } from '../../shared/Overview';
import { Plus } from 'lucide-react';
import supersign from '../assets/schwalbe-supersign.png';
import { Link } from '@tanstack/react-router';
import { tools } from '../app/toolRegistry';

const shortcuts = tools.filter(tool => tool.available && tool.route).map(tool => ({
  ...tool, icon: <tool.icon size={18} />,
}));

export function ToolHub() {
  return (
    <>
      <Overview tools={shortcuts} owner="desktop" load={window.toolkit.overview}
        link={(id, content, className) => <Link className={className} to={shortcuts.find(t => t.id === id)!.route!}>{content}</Link>}>
        <section className="welcome-banner">
          <div>
            <span className="banner-tag"><span /> BUILT FOR THE EVERYDAY</span>
            <h1>Good work starts<br />with the right tools.</h1>
            <p>Your everyday utilities, together in one workspace.</p>
          </div>
          <div className="banner-art" aria-hidden="true"><img src={supersign} alt="" /></div>
        </section>
      </Overview>
      <div className="workspace-note">
        <Link className="note-symbol" to="/request-tool" aria-label="Request a tool" title="Request a tool">
          <Plus size={20} aria-hidden />
        </Link>
        <div>
          <strong>A toolkit that grows with you.</strong>
          <p>Select + to request a new tool.</p>
        </div>
      </div>
    </>
  );
}
