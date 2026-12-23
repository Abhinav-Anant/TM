import React, { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import api from '../../api';
import { Button, Card, Field, ChipRow, ErrorNote } from '../../ui';
import { rupees, grams, billBody, tagFromScan } from '../../lib/shop';
import Scanner from './Scanner';
import { CustomerPicker, shopPath, message, styles } from './common';

const MODES = ['UPI', 'Cash', 'Card', 'Bank transfer'];

/** Scan pieces, choose the customer, take payment. The server does the arithmetic. */
const BillScreen = () => {
    const [customer, setCustomer] = useState(null);
    const [pieces, setPieces] = useState([]);
    const [form, setForm] = useState({ discount: '', paid: '', mode: 'UPI', pan: '' });
    const [quote, setQuote] = useState(null);
    const [error, setError] = useState('');
    const [done, setDone] = useState(null);
    const [busy, setBusy] = useState(false);
    const body = billBody({ customer: customer?._id, pieces, ...form });
    const key = JSON.stringify(body);

    useEffect(() => {
        if (!pieces.length) { setQuote(null); return undefined; }
        let stale = false;
        api.post(shopPath('/bills/quote'), JSON.parse(key))
            .then(({ data }) => { if (!stale) { setQuote(data.quote); setError(''); } })
            .catch((e) => { if (!stale) { setQuote(null); setError(message(e)); } });
        return () => { stale = true; };
    }, [key, pieces.length]);

    const add = async (tag) => {
        try {
            const { data } = await api.get(shopPath('/items'), { params: { q: tag, status: 'In stock' } });
            const piece = data.items.find((i) => tagFromScan(i.tag) === tag);
            if (!piece) { setError(`${tag} is not in stock`); return; }
            setPieces((list) => (list.some((p) => p._id === piece._id) ? list : [...list, piece]));
            setError('');
        } catch (e) { setError(message(e)); }
    };
    const save = async () => {
        setBusy(true);
        try {
            const { data } = await api.post(shopPath('/bills'), body);
            setDone(data.bill);
            setPieces([]); setCustomer(null); setForm({ discount: '', paid: '', mode: 'UPI', pan: '' });
        } catch (e) { setError(message(e)); }
        setBusy(false);
    };
    const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

    return (
        <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
            {done && <Card><Text style={styles.strong}>{done.number} saved</Text><Text style={styles.muted}>Total {rupees(done.total)} · balance {rupees(done.balance)}. Print it from the computer.</Text></Card>}
            <CustomerPicker value={customer} onChange={setCustomer} />
            <Scanner onTag={add} />
            {pieces.map((p) => (
                <Card key={p._id} onPress={() => setPieces((list) => list.filter((x) => x._id !== p._id))}>
                    <Text style={styles.strong}>{p.tag} · {p.name}</Text>
                    <Text style={styles.muted}>{grams(p.netWt)}{quote ? ` · ${rupees(quote.lines.find((l) => l.item === p._id)?.amount)}` : ''} · tap to remove</Text>
                </Card>
            ))}
            {pieces.length > 0 && <>
                <Field label="Discount (₹)" keyboardType="decimal-pad" value={form.discount} onChangeText={set('discount')} />
                <Field label="Amount paid now (₹)" keyboardType="decimal-pad" value={form.paid} onChangeText={set('paid')} />
                <ChipRow options={MODES} value={form.mode} onChange={set('mode')} />
                {(quote?.total > 200000 || /PAN/.test(error)) && <Field label="Buyer's PAN" autoCapitalize="characters" maxLength={10} value={form.pan} onChangeText={set('pan')} />}
            </>}
            <ErrorNote text={error} />
            {quote && (
                <Card>
                    <View style={styles.row}><Text style={styles.body}>GST {quote.gstRate}%</Text><Text style={styles.body}>{rupees(quote.gst)}</Text></View>
                    <View style={styles.row}><Text style={styles.strong}>To pay</Text><Text style={styles.strong}>{rupees(quote.total)}</Text></View>
                    <View style={styles.row}><Text style={styles.body}>Balance</Text><Text style={styles.body}>{rupees(quote.balance)}</Text></View>
                </Card>
            )}
            <Button title="Save bill" onPress={save} busy={busy} disabled={!quote || !customer} />
        </ScrollView>
    );
};

export default BillScreen;
