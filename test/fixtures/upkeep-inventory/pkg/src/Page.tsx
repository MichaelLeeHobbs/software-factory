import { memo, useState } from 'react';
import { fmtBytes } from './index';
import parseDate, { formatDate } from './dates.js';

const Row = memo((props: { label: string }) => <li>{props.label}</li>);

export const Page = ({ size }: { size: number }) => {
  const [open, setOpen] = useState(false);
  const handleClick = () => setOpen(!open);
  function label(): string {
    return `${fmtBytes(size)} ${formatDate(parseDate('2026-01-01'))}`;
  }
  return <Row label={label()} onClick={handleClick} />;
};
