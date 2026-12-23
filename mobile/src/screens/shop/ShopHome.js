import React, { useState } from 'react';
import { ScrollView, Text, View, RefreshControl } from 'react-native';
import api from '../../api';
import { useAuth, canManage } from '../../auth';
import { Button, Card, Section, Tile, Field, ErrorNote, Loading, Empty, notify } from '../../ui';
import { rupees, grams } from '../../lib/shop';
import { useShop, shopPath, message, styles } from './common';

const RATES = [['gold24', '24K gold'], ['gold22', '22K gold'], ['gold18', '18K gold'], ['silver', 'Silver 999']];

const ShopHome = ({ navigation }) => {
    const { user } = useAuth();
    const { data, error, load } = useShop('/dashboard');
    const [rates, setRates] = useState(null);
    if (!data) return error ? <View style={styles.screen}><ErrorNote text={error} /><Button title="Try again" onPress={load} /></View> : <Loading />;

    const saveRates = async () => {
        try {
            await api.put(shopPath('/rates'), rates);
            setRates(null);
            load();
        } catch (e) { notify('Not saved', message(e)); }
    };

    return (
        <ScrollView contentContainerStyle={styles.screen} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
            <ErrorNote text={error} />
            <View style={styles.wrap}>
                {RATES.map(([key, label]) => <Tile key={key} label={`${label} / g`} value={data.rate ? rupees(data.rate[key]) : 'Not set'} />)}
                {data.sales && <>
                    <Tile label="Sales today" value={rupees(data.sales.today.total)} />
                    <Tile label="Payments pending" value={rupees(data.dues.amount)} />
                </>}
            </View>
            {user.role === 'admin' && (rates ? (
                <Card style={{ marginTop: 12 }}>
                    {RATES.map(([key, label]) => <Field key={key} label={`${label}, ₹ per gram`} keyboardType="decimal-pad" value={String(rates[key] ?? '')} onChangeText={(v) => setRates((r) => ({ ...r, [key]: v }))} />)}
                    <Button title="Save rate" onPress={saveRates} />
                </Card>
            ) : <Button title="Set today's rate" kind="secondary" style={{ marginTop: 12 }} onPress={() => setRates(Object.fromEntries(RATES.map(([key]) => [key, data.rate?.[key] ?? ''])))} />)}

            <Section title="At the counter">
                <View style={{ gap: 8 }}>
                    <Button title="New bill" onPress={() => navigation.navigate('ShopBill')} />
                    <Button title="Look up a piece" kind="secondary" onPress={() => navigation.navigate('ShopPiece')} />
                    <Button title="Job cards" kind="secondary" onPress={() => navigation.navigate('ShopJobs')} />
                    <Button title="Customers" kind="secondary" onPress={() => navigation.navigate('ShopCustomers')} />
                    <Button title="Stock count" kind="secondary" onPress={() => navigation.navigate('ShopCount')} />
                    {canManage(user) && <Button title="Assistant" kind="secondary" onPress={() => navigation.navigate('ShopAssistant')} />}
                </View>
            </Section>

            <Section title="Jobs due in three days">
                {!data.jobs.due.length && <Empty text="Nothing due." />}
                {data.jobs.due.map((j) => (
                    <Card key={j._id} onPress={() => navigation.navigate('ShopJobs')}>
                        <Text style={styles.strong}>{j.number} · {j.customer?.name}</Text>
                        <Text style={styles.body}>{j.description}</Text>
                        <Text style={styles.muted}>{j.dueDate} · {j.status}</Text>
                    </Card>
                ))}
            </Section>

            <Section title="Stock in the shop">
                {data.stock.map((s) => (
                    <Card key={`${s.metal}${s.purity}`}><Text style={styles.strong}>{s.metal} {s.purity}</Text><Text style={styles.muted}>{s.pieces} pieces · {grams(s.netWt)}</Text></Card>
                ))}
            </Section>
        </ScrollView>
    );
};

export default ShopHome;
