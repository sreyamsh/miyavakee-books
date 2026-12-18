// Three CSV exports (fair haul, updated library, remaining wishlist). Each is a full-height
// download button; where the browser can share files (iPhone, Android Chrome) a Share button
// sits beside it so the file can go straight to Files, AirDrop or mail.

import { Download, FileSpreadsheet } from 'lucide-react';
import { useMemo } from 'react';
import { Button } from '../../components/Button';
import { useToast } from '../../components/Toast';
import { fairHaulCsv, remainingWishlistCsv, updatedLibraryCsv } from '../../lib/csv';
import { formatCount, plural } from '../../lib/format';
import { isIos } from '../../lib/pwa';
import { useCatalog } from '../../state';
import { canShareFiles, CSV_MIME, datedFilename, makeTextFile, saveFile, shareFile } from './download';
import { Section } from './Section';
import { ShareButton } from './ShareButton';

interface ExportCardProps {
  title: string;
  summary: string;
  button: string;
  base: string;
  build: () => string;
  canShare: boolean;
  disabled?: boolean;
}

function ExportCard({ title, summary, button, base, build, canShare, disabled = false }: ExportCardProps) {
  const toast = useToast();

  const make = () => makeTextFile(build(), datedFilename(base, 'csv'), CSV_MIME);

  const download = () => {
    try {
      const file = make();
      saveFile(file);
      toast.show({ message: `Saved ${file.name}. Look in your Downloads.` });
    } catch {
      toast.show({ message: 'Could not make that file. Try again.', tone: 'error' });
    }
  };

  const share = async () => {
    let file: File;
    try {
      file = make();
    } catch {
      toast.show({ message: 'Could not make that file. Try again.', tone: 'error' });
      return;
    }
    const result = await shareFile(file, title);
    if (result === 'failed') toast.show({ message: 'Sharing did not work here. Use the export button instead.', tone: 'error' });
  };

  return (
    <div className="border-t border-hairline-strong pt-4 first:border-t-0 first:pt-0">
      <h3 className="font-display text-lg font-semibold leading-tight">{title}</h3>
      <p className="mt-0.5 text-base leading-snug text-sepia">{summary}</p>
      <div className={`mt-3 grid gap-2 ${canShare ? 'grid-cols-[minmax(0,1fr)_auto]' : ''}`}>
        <Button icon={<Download size={20} />} onClick={download} disabled={disabled}>
          {button}
        </Button>
        {canShare ? <ShareButton label={`Share ${title}`} onClick={share} disabled={disabled} /> : null}
      </div>
    </div>
  );
}

export function ExportSection() {
  const { records, fair, stats } = useCatalog();
  const canShare = useMemo(() => canShareFiles(CSV_MIME), []);

  return (
    <Section
      id="export"
      title="Export lists"
      icon={<FileSpreadsheet size={22} />}
      intro="Spreadsheets for your computer. They are made on this phone, so they work with no signal."
    >
      <ExportCard
        title="Fair haul"
        summary={stats.haul === 0 ? 'Nothing in your bag yet.' : `${plural(stats.haul, 'book')} in your bag${stats.unlisted > 0 ? `, ${formatCount(stats.unlisted)} not on any list` : ''}.`}
        button="Export Fair Haul CSV"
        base="fair-haul"
        build={() => fairHaulCsv(fair)}
        canShare={canShare}
        disabled={stats.haul === 0}
      />
      <ExportCard
        title="Updated library"
        summary={`${plural(stats.owned, 'book')} you own${stats.haul > 0 ? `, plus ${formatCount(stats.haul)} from the fair` : ''}.`}
        button="Export Updated Library CSV"
        base="updated-library"
        build={() => updatedLibraryCsv(records, fair)}
        canShare={canShare}
      />
      <ExportCard
        title="Remaining wishlist"
        summary={`${plural(stats.wishlistLeft, 'title')} still to buy.`}
        button="Export Remaining Wishlist CSV"
        base="remaining-wishlist"
        build={() => remainingWishlistCsv(records, fair)}
        canShare={canShare}
      />
      {canShare && isIos() ? (
        <p className="text-sm leading-snug text-sepia">On iPhone, Share is the most reliable way to keep a file: choose Save to Files.</p>
      ) : null}
    </Section>
  );
}
