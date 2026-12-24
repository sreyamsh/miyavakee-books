// The Backup tab: today's haul, export, import, full backup, install, storage, and the danger
// zone. One column on a phone (most-used first); two columns from md up.

import { ShoppingBag } from 'lucide-react';
import { InstallPrompt } from '../components/InstallPrompt';
import { StatLine } from '../components/StatLine';
import { useCatalog } from '../state';
import { BackupJsonSection } from './backup/BackupJsonSection';
import { DangerZone } from './backup/DangerZone';
import { ExportSection } from './backup/ExportSection';
import { ImportSection } from './backup/ImportSection';
import { KeepAwakeRow } from './backup/KeepAwakeRow';
import { Section } from './backup/Section';
import { SheetTestSection } from './backup/SheetTestSection';
import { StorageStatus } from './backup/StorageStatus';

export default function BackupView() {
  const { stats } = useCatalog();
  return (
    <div className="flex flex-col gap-4 pt-4 md:grid md:grid-cols-2 md:items-start md:gap-5">
      <Section id="summary" title="Your fair haul" icon={<ShoppingBag size={22} />} className="md:col-span-2">
        <StatLine
          items={[
            { label: 'in your bag', value: stats.haul },
            { label: 'not on a list', value: stats.unlisted },
            { label: 'wishlist left', value: stats.wishlistLeft },
          ]}
        />
      </Section>
      {/* temporary: proof step for Google Sheet sync, near the top so it is easy to find */}
      <SheetTestSection className="md:col-span-2" />
      <KeepAwakeRow />
      <InstallPrompt />
      <ExportSection />
      <ImportSection />
      <BackupJsonSection />
      <StorageStatus />
      <DangerZone />
    </div>
  );
}
