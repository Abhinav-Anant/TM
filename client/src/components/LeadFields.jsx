import React from 'react';
import { PRODUCTS, SOURCES, INDUSTRIES } from '../utils/leadFormat';
import { INDIA_LOCATIONS, STATES } from '../utils/indiaLocations';
import { OTHER } from '../utils/leadForm';

// The fields of a lead, shared by the "Add lead" form and the "Edit lead" dialog.
// The parent owns the <form> and its grid; `col-span-full` keeps notes full-width in either.

// `owners`: people to assign to, or omit to hide the owner picker (editing reassigns separately).
const LeadFields = ({ form, setForm, owners, currentUserId }) => {
  const bind = (key) => ({
    value: form[key],
    onChange: (event) => setForm({ ...form, [key]: event.target.value }),
  });

  return (
    <>
      <input {...bind('company')} className="field" placeholder="Company" aria-label="Company" />
      <input {...bind('contactName')} className="field" placeholder="Contact name" aria-label="Contact name" />
      <input {...bind('phone')} className="field" placeholder="Phone" aria-label="Phone" />
      <input {...bind('email')} className="field" placeholder="Email" aria-label="Email" type="email" />
      <div className="select-wrap">
        <select {...bind('product')} className="field cursor-pointer" aria-label="Product">
          {PRODUCTS.map((product) => <option key={product} value={product}>{product}</option>)}
        </select>
      </div>
      <div className="select-wrap">
        <select {...bind('source')} className="field cursor-pointer" aria-label="Source">
          {SOURCES.map((source) => <option key={source} value={source}>{source}</option>)}
        </select>
      </div>
      <input {...bind('value')} className="field" placeholder="Value in ₹" aria-label="Value in rupees" type="number" min="0" />
      <div className="select-wrap">
        <select
          value={form.state}
          onChange={(event) => setForm({ ...form, state: event.target.value, city: '', cityOther: '' })}
          className="field cursor-pointer"
          aria-label="State"
        >
          <option value="">State</option>
          {STATES.map((state) => <option key={state} value={state}>{state}</option>)}
        </select>
      </div>
      <div className="select-wrap">
        <select {...bind('city')} className="field cursor-pointer" aria-label="City" disabled={!form.state}>
          <option value="">{form.state ? 'City' : 'Pick a state first'}</option>
          {(INDIA_LOCATIONS[form.state] || []).map((city) => <option key={city} value={city}>{city}</option>)}
          {form.state && <option value={OTHER}>Other</option>}
        </select>
      </div>
      {form.city === OTHER && (
        <input {...bind('cityOther')} className="field" placeholder="City name" aria-label="City name" />
      )}
      <div className="select-wrap">
        <select {...bind('industry')} className="field cursor-pointer" aria-label="Industry">
          <option value="">Industry</option>
          {INDUSTRIES.map((industry) => <option key={industry} value={industry}>{industry}</option>)}
        </select>
      </div>
      {form.industry === OTHER && (
        <input {...bind('industryOther')} className="field" placeholder="Industry name" aria-label="Industry name" />
      )}
      {owners && (
        <div className="select-wrap">
          <select {...bind('owner')} className="field cursor-pointer" aria-label="Assign to">
            <option value="">Assign to me</option>
            {owners
              .filter((person) => person._id !== currentUserId)
              .map((person) => <option key={person._id} value={person._id}>{person.name}</option>)}
          </select>
        </div>
      )}
      <textarea
        {...bind('notes')}
        className="field col-span-full min-h-[88px]"
        placeholder="Notes - anything specific about this lead"
        aria-label="Notes"
      />
    </>
  );
};

export default LeadFields;
