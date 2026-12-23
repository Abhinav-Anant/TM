import React, { useState } from 'react';
import { ScrollView, Text, View, Linking } from 'react-native';
import api from '../../api';
import { Button, Card, Field, ErrorNote } from '../../ui';
import { rupees, matchCustomers } from '../../lib/shop';
import { useShop, shopPath, message, styles } from './common';

const CustomersScreen = () => {
    const { data, error, load } = useShop('/customers');
    const [words, setWords] = useState('');
    const [form, setForm] = useState(null);
    const [history, setHistory] = useState(null);
    const [problem, setProblem] = useState('');
    const save = async () => {
        try {
            await api.post(shopPath('/customers'), form);
            setForm(null); setProblem(''); load();
        } catch (e) { setProblem(message(e)); }
    };
    const open = async (customer) => {
        try {
            const res = await api.get(shopPath(`/customers/${customer._id}/history`));
            setHistory(res.data); setProblem('');
        } catch (e) { setProblem(message(e)); }
    };
    const list = words.trim() ? matchCustomers(data?.customers, words) : (data?.customers || []).slice(0, 30);

    return (
        <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
            <ErrorNote text={error || problem} />
            {form ? (
                <Card>
                    <Field label="Name" value={form.name} onChangeText={(name) => setForm((f) => ({ ...f, name }))} />
                    <Field label="Mobile number" keyboardType="phone-pad" value={form.phone} onChangeText={(phone) => setForm((f) => ({ ...f, phone }))} />
                    <Field label="Address" value={form.address} onChangeText={(address) => setForm((f) => ({ ...f, address }))} />
                    <Button title="Save customer" onPress={save} />
                </Card>
            ) : <Button title="New customer" onPress={() => setForm({ name: '', phone: '', address: '' })} style={{ marginBottom: 12 }} />}
            <Field placeholder="Search name or mobile" value={words} onChangeText={setWords} />
            {list.map((c) => (
                <Card key={c._id}>
                    <Text style={styles.strong}>{c.name}</Text>
                    <Text style={styles.muted}>{c.phone}</Text>
                    <View style={[styles.wrap, { marginTop: 8 }]}>
                        <Button title="Call" kind="secondary" onPress={() => Linking.openURL(`tel:+${c.phone}`)} />
                        <Button title="History" kind="secondary" onPress={() => open(c)} />
                    </View>
                    {history?.customer._id === c._id && <>
                        {history.spent !== undefined && <Text style={styles.body}>Bought {rupees(history.spent)} in all</Text>}
                        {history.bills.map((b) => <Text key={b._id} style={styles.muted}>{b.date} · {b.number} · {rupees(b.total)}{b.balance ? ` · ${rupees(b.balance)} due` : ''}</Text>)}
                        {history.jobs.map((j) => <Text key={j._id} style={styles.muted}>{j.number} · {j.type} · {j.status}</Text>)}
                        {!history.bills.length && !history.jobs.length && <Text style={styles.muted}>Nothing yet.</Text>}
                    </>}
                </Card>
            ))}
        </ScrollView>
    );
};

export default CustomersScreen;
