import React, { useState } from 'react';
import { ScrollView, Text, View, Image } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import api from '../../api';
import { useAuth, canManage } from '../../auth';
import { Button, Card, Field, ChipRow, DateField, ErrorNote, Empty, Loading, notify } from '../../ui';
import { rupees } from '../../lib/shop';
import { useShop, sendPhoto, CustomerPicker, shopPath, message, styles } from './common';

const BLANK = { type: 'Custom order', purity: '22K', description: '', dueDate: '', estimate: '', advance: '', photos: [], shots: [] };

const NewJob = ({ onSaved }) => {
    const { user } = useAuth();
    const { data: options } = useShop('/options');
    const [customer, setCustomer] = useState(null);
    const [form, setForm] = useState(BLANK);
    const [words, setWords] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

    const photo = async () => {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        const result = await (permission.granted ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync)({ quality: 0.6 });
        if (result.canceled) return;
        setBusy(true);
        try {
            const { url } = await sendPhoto('/photos', result.assets[0]);
            setForm((f) => ({ ...f, photos: [...f.photos, url], shots: [...f.shots, result.assets[0].uri] }));
        } catch (e) { setError(message(e)); }
        setBusy(false);
    };
    // Management can dictate the order with the keyboard's microphone and have the form filled in.
    const read = async () => {
        setBusy(true);
        try {
            const { data } = await api.post(shopPath('/ai/job-draft'), { text: words }, { timeout: 90000 });
            const { customerName, phone, advance, estWeight, ...draft } = data.draft;
            setForm((f) => ({ ...f, ...draft, advance: advance ? String(advance) : '', estWeight: estWeight ? String(estWeight) : '' }));
            if (customerName) setError(`Choose the customer: ${customerName} ${phone}`);
        } catch (e) { setError(message(e)); }
        setBusy(false);
    };
    const save = async () => {
        setBusy(true);
        try {
            const { shots, ...body } = form;
            await api.post(shopPath('/jobs'), { ...body, customer: customer._id });
            setForm(BLANK); setCustomer(null); setWords(''); setError('');
            onSaved();
        } catch (e) { setError(message(e)); }
        setBusy(false);
    };

    return (
        <Card>
            {canManage(user) && <>
                <Field label="Say or type the order" multiline value={words} onChangeText={setWords} />
                <Button title="Fill the form" kind="secondary" onPress={read} busy={busy} disabled={!words.trim()} style={{ marginBottom: 14 }} />
            </>}
            <CustomerPicker value={customer} onChange={setCustomer} />
            <ChipRow options={options?.jobTypes || [form.type]} value={form.type} onChange={set('type')} />
            <ChipRow options={options ? [...options.purities.gold, ...options.purities.silver] : [form.purity]} value={form.purity} onChange={set('purity')} style={{ marginBottom: 10 }} />
            <Field label="What is to be done" multiline value={form.description} onChangeText={set('description')} />
            <DateField label="Promised date" value={form.dueDate} onChange={set('dueDate')} />
            <Field label="Estimate (₹)" keyboardType="decimal-pad" value={form.estimate} onChangeText={set('estimate')} />
            <Field label="Advance taken (₹), by UPI. Use the computer for cash." keyboardType="decimal-pad" value={form.advance} onChangeText={set('advance')} />
            <View style={styles.wrap}>{form.shots.map((uri) => <Image key={uri} source={{ uri }} style={styles.photo} />)}</View>
            <Button title="Take a photo" kind="secondary" onPress={photo} busy={busy} style={{ marginVertical: 10 }} />
            <ErrorNote text={error} />
            <Button title="Save job card" onPress={save} busy={busy} disabled={!customer || !form.description.trim() || !form.dueDate} />
        </Card>
    );
};

const JobsScreen = () => {
    const { data, error, load } = useShop('/jobs');
    const { data: options } = useShop('/options');
    const [adding, setAdding] = useState(false);
    const move = async (job, status) => {
        try { await api.put(shopPath(`/jobs/${job._id}`), { status }); load(); } catch (e) { notify('Not saved', message(e)); }
    };
    if (!data) return error ? <ErrorNote text={error} /> : <Loading />;
    const open = data.jobs.filter((j) => !['Delivered', 'Cancelled'].includes(j.status));

    return (
        <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
            <Button title={adding ? 'Close' : 'New job card'} onPress={() => setAdding((a) => !a)} style={{ marginBottom: 12 }} />
            {adding && <NewJob onSaved={() => { setAdding(false); load(); }} />}
            {!open.length && <Empty text="No open job cards." />}
            {open.map((j) => (
                <Card key={j._id}>
                    <Text style={styles.strong}>{j.number} · {j.customer?.name}</Text>
                    <Text style={styles.body}>{j.description}</Text>
                    <Text style={styles.muted}>{j.type} · promised {j.dueDate} · {j.karigar?.name || 'not given out'} · advance {rupees(j.advance)}</Text>
                    {!j.bill && <ChipRow options={(options?.jobStatuses || [j.status]).filter((s) => s !== 'Cancelled')} value={j.status} onChange={(s) => s !== j.status && move(j, s)} />}
                </Card>
            ))}
        </ScrollView>
    );
};

export default JobsScreen;
