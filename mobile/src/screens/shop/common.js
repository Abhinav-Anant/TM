import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import api, { uploadForm } from '../../api';
import { Field, Card } from '../../ui';
import { matchCustomers } from '../../lib/shop';
import { colors } from '../../theme';

export const shopPath = (path) => `/api/jewellery${path}`;
export const message = (e) => e.response?.data?.message || 'That did not work. Try again.';

/** GETs a shop endpoint every time the screen comes back into view. */
export const useShop = (path, params) => {
    const [data, setData] = useState(null);
    const [error, setError] = useState('');
    const query = JSON.stringify(params || {});
    const load = useCallback(() => {
        if (!path) return;
        api.get(shopPath(path), { params: JSON.parse(query) })
            .then((res) => { setData(res.data); setError(''); })
            .catch((e) => setError(message(e)));
    }, [path, query]);
    useFocusEffect(load);
    return { data, error, load };
};

export const sendPhoto = (path, asset, timeout) => uploadForm(shopPath(path), 'image', [asset], timeout);

/** Type part of a name or mobile number and tap the person. */
export const CustomerPicker = ({ value, onChange }) => {
    const { data } = useShop('/customers');
    const [words, setWords] = useState('');
    if (value) {
        return (
            <Card onPress={() => onChange(null)}>
                <Text style={styles.strong}>{value.name}</Text>
                <Text style={styles.muted}>{value.phone} · tap to change</Text>
            </Card>
        );
    }
    return (
        <View>
            <Field label="Customer" placeholder="Name or mobile number" value={words} onChangeText={setWords} />
            {matchCustomers(data?.customers, words).map((c) => (
                <Card key={c._id} onPress={() => { onChange(c); setWords(''); }}>
                    <Text style={styles.strong}>{c.name}</Text>
                    <Text style={styles.muted}>{c.phone}</Text>
                </Card>
            ))}
        </View>
    );
};

export const styles = StyleSheet.create({
    screen: { padding: 16, paddingBottom: 60 },
    strong: { color: colors.text, fontSize: 15, fontWeight: '600' },
    muted: { color: colors.muted, fontSize: 12, marginTop: 2 },
    body: { color: colors.text, fontSize: 14, marginTop: 4 },
    row: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    photo: { width: 96, height: 96, borderRadius: 10, marginRight: 8, marginTop: 8 },
});
