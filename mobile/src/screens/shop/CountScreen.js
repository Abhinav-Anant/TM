import React, { useState } from 'react';
import { ScrollView, Text } from 'react-native';
import api from '../../api';
import { Button, Card, Field, ErrorNote } from '../../ui';
import Scanner from './Scanner';
import { useShop, shopPath, message, styles } from './common';

/** Walk the trays scanning each tag; the app lists what is missing when you finish. */
const CountScreen = () => {
    const { data, error, load } = useShop('/counts');
    const [tray, setTray] = useState('');
    const [problem, setProblem] = useState('');
    const open = data?.counts.find((c) => !c.finishedAt);
    const act = async (path, body) => {
        try { await api.post(shopPath(path), body); setProblem(''); load(); } catch (e) { setProblem(message(e)); }
    };

    return (
        <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
            <ErrorNote text={error || problem} />
            {open ? <>
                <Text style={styles.strong}>{open.tray ? `Tray ${open.tray}` : 'Whole shop'}: {open.scanned.length} of {open.expected} scanned</Text>
                <Scanner onTag={(tag) => act(`/counts/${open._id}/scan`, { tag })} />
                <Button title="Finish count" onPress={() => act(`/counts/${open._id}/finish`, {})} />
                <Text style={styles.muted}>{open.scanned.join(', ')}</Text>
            </> : <>
                <Field label="Tray (empty for the whole shop)" value={tray} onChangeText={setTray} />
                <Button title="Start a count" onPress={() => act('/counts', { tray })} style={{ marginBottom: 12 }} />
            </>}
            {data?.counts.filter((c) => c.finishedAt).slice(0, 10).map((c) => (
                <Card key={c._id}>
                    <Text style={styles.strong}>{c.date} · {c.tray || 'Whole shop'}</Text>
                    <Text style={styles.body}>Missing: {c.missing.join(', ') || 'none'}</Text>
                    <Text style={styles.muted}>Counted by {c.startedBy?.name}{c.verifiedBy ? ` · checked by ${c.verifiedBy.name}` : ''}</Text>
                    {!c.verifiedBy && <Button title="Check this count" kind="secondary" onPress={() => act(`/counts/${c._id}/verify`, {})} style={{ marginTop: 8 }} />}
                </Card>
            ))}
        </ScrollView>
    );
};

export default CountScreen;
