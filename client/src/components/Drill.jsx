import React from 'react';
import { Link } from 'react-router-dom';

// A count can sit inside a card that is itself clickable; the count wins.
const stop = (e) => e.stopPropagation();

/**
 * A number, tile or row that opens the rows behind it. With no `to` (no access, or
 * nothing to show) it renders as plain, unclickable content in the same box.
 */
const Drill = ({ to, className = '', title, children, ...rest }) => (to
  ? <Link to={to} viewTransition title={title} className={`drill ${className}`} onClick={stop} {...rest}>{children}</Link>
  : <div className={className} {...rest}>{children}</div>);

/** An inline count: underlined and clickable when non-zero, plain otherwise. */
export const DrillCount = ({ to, value, className = '', title }) => (value && to
  ? <Link to={to} viewTransition title={title} className={`drill-count num ${className}`} onClick={stop}>{value}</Link>
  : <span className={`num ${className}`}>{value}</span>);

export default Drill;
