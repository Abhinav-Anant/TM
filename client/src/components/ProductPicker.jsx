import React, { useCallback, useContext, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import axiosInstance from '../utils/axiosInstance';
import { API_PATHS } from '../utils/apiPaths';
import { UserContext } from '../context/userContext';

const ADD = '__add';

/** The product catalogue (a tree up to maxDepth levels), flat, each node with its path label. */
export const useProducts = () => {
  const [state, setState] = useState({ products: [], maxDepth: 5 });
  const reload = useCallback(async () => {
    try {
      const { data } = await axiosInstance.get(API_PATHS.PRODUCTS.BASE);
      setState({ products: data.products || [], maxDepth: data.maxDepth || 5 });
    } catch { /* the pickers just stay empty */ }
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload };
};

/** Root-first list of nodes from the root down to `id`. */
const pathTo = (products, id) => {
  const byId = new Map(products.map((p) => [p._id, p]));
  const path = [];
  for (let node = byId.get(id); node; node = byId.get(node.parent)) path.unshift(node);
  return path;
};

/**
 * One dropdown per level: product, then sub-product, down to maxDepth. `value` is the chosen node's id.
 * Admins get an "Add..." entry on every level, so the catalogue grows from the lead form itself.
 */
export const ProductPicker = ({ products, maxDepth, reload, value, onChange }) => {
  const { user } = useContext(UserContext);
  const isAdmin = user?.role === 'admin';
  const path = pathTo(products, value);
  const childrenOf = (parent) => products.filter((p) => (p.parent || null) === parent);

  const add = async (parent) => {
    const name = window.prompt(parent ? `New sub-product under ${parent.label}` : 'New product name');
    if (!name || !name.trim()) return;
    try {
      const { data } = await axiosInstance.post(API_PATHS.PRODUCTS.BASE, { name: name.trim(), parent: parent?._id || null });
      await reload();
      onChange(data.product._id);
      toast.success(`Added ${name.trim()}`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not add the product');
    }
  };

  // Levels to draw: every chosen one, plus the next if it has options (or an admin could add one).
  const levels = [];
  for (let i = 0; i < maxDepth; i += 1) {
    const parent = i === 0 ? null : path[i - 1];
    if (i > 0 && !parent) break;
    const options = childrenOf(parent?._id || null);
    if (!options.length && !isAdmin) break;
    levels.push({ parent, options, selected: path[i]?._id || '' });
    if (!path[i]) break;
  }

  return levels.map(({ parent, options, selected }, i) => (
    <div className="select-wrap" key={parent?._id || 'root'}>
      <select
        className="field cursor-pointer"
        aria-label={i === 0 ? 'Product' : `Sub-product of ${parent.name}`}
        value={selected}
        onChange={(e) => {
          if (e.target.value === ADD) return add(parent);
          onChange(e.target.value || parent?._id || '');
        }}
      >
        <option value="">{i === 0 ? 'Choose product' : `Any ${parent.name}`}</option>
        {options.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
        {isAdmin && <option value={ADD}>{i === 0 ? '+ Add product…' : '+ Add sub-product…'}</option>}
      </select>
    </div>
  ));
};

/** One flat dropdown over the whole tree, for filters: choosing a product includes everything under it. */
export const ProductFilter = ({ products, value, onChange, className = 'field cursor-pointer' }) => (
  <div className="select-wrap">
    <select className={className} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Filter by product">
      <option value="">All products</option>
      {[...products].sort((a, b) => a.label.localeCompare(b.label)).map((p) => (
        <option key={p._id} value={p._id}>{p.label}</option>
      ))}
    </select>
  </div>
);
