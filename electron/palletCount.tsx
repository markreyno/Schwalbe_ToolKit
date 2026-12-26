import { createRoot } from 'react-dom/client';
import { PalletCountForm } from '../shared/PalletCountForm';
import type { CountSample, SamplePhotos } from '../shared/palletCounts';

declare function queueInventory(sample: CountSample, photos: SamplePhotos): Promise<void>;

const host = document.getElementById('count-form')!;
const home = document.getElementById('home')!;
const root = createRoot(host);
function closeForm() {
  root.render(null);
  host.hidden = true;
  home.hidden = false;
  window.scrollTo(0, 0);
}
document.getElementById('count-start')!.onclick = () => {
  home.hidden = true;
  host.hidden = false;
  root.render(<PalletCountForm mobile cancel={closeForm} save={async (sample, photos) => {
    await queueInventory(sample, photos);
    closeForm();
  }} />);
};
