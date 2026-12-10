import { INDUSTRIES } from './leadFormat';
import { INDIA_LOCATIONS } from './indiaLocations';

// Form state <-> API payload for a lead, shared by the "Add lead" form and the "Edit lead" dialog.

export const OTHER = 'Other';

export const BLANK_LEAD = {
  company: '', contactName: '', phone: '', email: '', productId: '', source: 'Other', value: '',
  state: '', city: '', cityOther: '', industry: '', industryOther: '', notes: '', owner: '',
};

/** The form keeps "Other" and its write-in apart; the API only wants the final word. */
export const toLeadPayload = ({ cityOther, industryOther, ...form }) => ({
  ...form,
  city: form.city === OTHER ? cityOther.trim() : form.city,
  industry: form.industry === OTHER ? industryOther.trim() : form.industry,
  owner: form.owner || undefined,
  // Left out when nothing was picked, so editing never resets a lead's product.
  productId: form.productId || undefined,
});

/** A saved lead back into form state: a city or industry not in the lists becomes "Other" + its write-in. */
export const leadToForm = (lead) => {
  const knownCity = !lead.city || (INDIA_LOCATIONS[lead.state] || []).includes(lead.city);
  const knownIndustry = !lead.industry || INDUSTRIES.includes(lead.industry);
  return {
    ...BLANK_LEAD,
    company: lead.company || '', contactName: lead.contactName || '', phone: lead.phone || '', email: lead.email || '',
    // The deepest level picked: productIds runs root first.
    productId: (lead.productIds || []).at(-1) || '', source: lead.source || 'Other', value: lead.value ?? '',
    state: lead.state || '', notes: lead.notes || '',
    city: knownCity ? lead.city || '' : OTHER, cityOther: knownCity ? '' : lead.city,
    industry: knownIndustry ? lead.industry || '' : OTHER, industryOther: knownIndustry ? '' : lead.industry,
  };
};

/** Why the form cannot be saved yet, or null. */
export const leadFormError = (form) => {
  if (!form.company.trim()) return 'Company is required';
  if (form.city === OTHER && !form.cityOther.trim()) return 'Type the city name';
  if (form.industry === OTHER && !form.industryOther.trim()) return 'Type the industry name';
  return null;
};
