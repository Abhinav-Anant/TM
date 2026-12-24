import React, { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import { LuPrinter } from 'react-icons/lu';
import { grams } from './shared';

const Tag = ({ item }) => {
  const svg = useRef(null);
  useEffect(() => { JsBarcode(svg.current, item.tag, { format: 'CODE128', height: 32, width: 1.4, fontSize: 11, margin: 2 }); }, [item.tag]);
  return (
    <div className="rounded p-1.5 text-center text-[10px] break-inside-avoid" style={{ background: "#fff", color: "#000", border: "1px solid #ccc" }}>
      <p className="truncate">{item.name}</p>
      <svg ref={svg} className="mx-auto max-w-full" />
      <p>{item.purity} · {grams(item.netWt)}{item.huid ? ` · ${item.huid}` : ''}</p>
    </div>
  );
};

/** A sheet of price tags to print and tie on. */
const Barcodes = ({ items, onClose }) => (
  <div>
    <div id="invoice" className="grid grid-cols-2 sm:grid-cols-4 gap-2">{items.map((i) => <Tag key={i._id} item={i} />)}</div>
    <div className="flex justify-end gap-2 mt-4 no-print">
      <button type="button" className="btn" onClick={onClose}>Close</button>
      <button type="button" className="btn btn-primary" onClick={() => window.print()}><LuPrinter /> Print</button>
    </div>
  </div>
);

export default Barcodes;
