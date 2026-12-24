import React, { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from './api';
import { useAuth, canManage } from './auth';
import { colors } from './theme';
import { Button, Chip, Loading } from './ui';

/**
 * "Ask your AI a question", on every screen, for managers. The same answers as the web panel: a short brief of
 * the screen, then questions answered only from the company's records, with the records shown.
 */

/** The web page a screen stands for, so the server can brief it. */
const PAGE = {
    Home: (p, role) => `/${role}/dashboard`,
    MyWork: () => '/my-work',
    Projects: () => '/projects',
    ProjectDetail: (p) => `/projects/${p?.id}`,
    TaskDetail: (p) => `/user/task-details/${p?.id}`,
    PersonTasks: (p, role) => `/${role}/tasks`,
    Calendar: () => '/calendar',
    Reports: () => '/reports',
    Progress: () => '/analytics',
};

// Earlier messages stay while the app is open, until "New chat" or another sign-in.
let saved = { user: null, turns: [] };

const Records = ({ result }) => (
    <View style={{ marginTop: 8 }}>
        {result.rows.slice(0, 10).map((row, i) => (
            <View key={i} style={styles.record}>
                <Text style={styles.recordTitle}>{row[result.columns[0].key]}</Text>
                {result.columns.slice(1).filter((c) => row[c.key] !== '' && row[c.key] != null).map((c) => (
                    <Text key={c.key} style={styles.meta}>{c.label}: {row[c.key]}</Text>
                ))}
            </View>
        ))}
        <Text style={styles.meta}>Searched: {result.searched.join(' · ')} · {result.total > 10 ? `showing 10 of ${result.total}` : `${result.total} records`}</Text>
    </View>
);

const Panel = ({ path, onClose }) => {
    const { user } = useAuth();
    const insets = useSafeAreaInsets();
    if (saved.user !== user._id) saved = { user: user._id, turns: [] };
    const [turns, setTurns] = useState(saved.turns);
    const [brief, setBrief] = useState(null);
    const [question, setQuestion] = useState('');
    const [busy, setBusy] = useState(false);
    const scroll = useRef(null);

    useEffect(() => {
        let live = true;
        api.post('/api/ai/brief', { path }, { timeout: 90000 })
            .then(({ data }) => { if (live) setBrief(data); })
            .catch(() => { if (live) setBrief({ text: 'Could not read this screen just now.' }); });
        return () => { live = false; };
    }, [path]);

    const keep = (next) => { saved.turns = next; setTurns(next); };
    const ask = async (text) => {
        const words = text.trim();
        if (!words || busy) return;
        const history = saved.turns.slice(-6).map((t) => ({ role: t.role, text: t.text }));
        keep([...saved.turns, { role: 'user', text: words }]);
        setQuestion('');
        setBusy(true);
        let answer;
        try {
            const { data } = await api.post('/api/ai/chat', { question: words, history, path }, { timeout: 120000 });
            answer = data.unavailable ? { text: data.unavailable.message } : { ...data, text: data.answer };
        } catch (error) {
            answer = { text: error.response?.data?.message || "Couldn't answer just now. Try again in a minute." };
        }
        keep([...saved.turns, { ...answer, role: 'assistant' }]);
        setBusy(false);
    };

    return (
        <Modal visible animationType="slide" onRequestClose={onClose}>
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.sheet, { paddingTop: insets.top }]}>
                <View style={styles.head}>
                    <Text style={styles.title}>Ask your AI</Text>
                    {turns.length > 0 && <Chip label="New chat" onPress={() => keep([])} disabled={busy} />}
                    <Chip label="Close" onPress={onClose} />
                </View>
                <ScrollView ref={scroll} contentContainerStyle={{ padding: 14 }} keyboardShouldPersistTaps="handled"
                    onContentSizeChange={() => turns.length && scroll.current?.scrollToEnd()}>
                    <Text style={styles.over}>ABOUT THIS SCREEN</Text>
                    {brief ? <View style={styles.bubble}><Text style={styles.text}>{brief.unavailable ? brief.unavailable.message : brief.text.replace(/^- /gm, '• ')}</Text></View> : <Loading />}
                    {!turns.length && (
                        <View style={styles.chips}>{brief?.suggestions?.map((s) => <Chip key={s} label={s} onPress={() => ask(s)} />)}</View>
                    )}
                    {turns.map((t, i) => (t.role === 'user'
                        ? <Text key={i} style={styles.mine}>{t.text}</Text>
                        : (
                            <View key={i} style={styles.bubble}>
                                <Text style={styles.text}>{t.text}</Text>
                                {t.results?.map((r) => <Records key={r.id} result={r} />)}
                                {t.results?.length > 0 && <Text style={styles.checked}>{t.grounded ? 'Figures checked' : 'Showing the records only'}</Text>}
                                <View style={styles.chips}>{t.suggestions?.map((s) => <Chip key={s} label={s} onPress={() => ask(s)} />)}</View>
                            </View>
                        )))}
                    {busy && <Loading />}
                </ScrollView>
                <View style={[styles.ask, { paddingBottom: 10 + insets.bottom }]}>
                    <TextInput style={styles.input} value={question} onChangeText={setQuestion} placeholder="Ask a question" placeholderTextColor="#9CA3AF"
                        accessibilityLabel="Your question" maxLength={500} returnKeyType="send" onSubmitEditing={() => ask(question)} />
                    <Button title="Ask" onPress={() => ask(question)} disabled={busy || !question.trim()} />
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
};

/** `route` is the screen showing now. */
export default function AskAi({ route }) {
    const { user } = useAuth();
    const insets = useSafeAreaInsets();
    const [open, setOpen] = useState(false);
    const [on, setOn] = useState(false);
    const manager = canManage(user);

    // Asked again on each screen, so an admin's switch takes effect without a restart.
    useEffect(() => {
        if (!manager) { setOn(false); return undefined; }
        let live = true;
        api.get('/api/ai/status').then(({ data }) => { if (live) setOn(Boolean(data.features?.chat)); }).catch(() => {});
        return () => { live = false; };
    }, [manager, route?.name]);

    if (!on || route?.name === 'TaskForm') return null;
    const path = PAGE[route?.name]?.(route.params, user.role === 'head' ? 'head' : 'admin') || '/other';
    return (
        <>
            <TouchableOpacity accessibilityRole="button" style={[styles.fab, { bottom: 72 + insets.bottom }]} onPress={() => setOpen(true)}>
                <Text style={styles.fabText}>✨ Ask your AI a question</Text>
            </TouchableOpacity>
            {open && <Panel path={path} onClose={() => setOpen(false)} />}
        </>
    );
}

const styles = StyleSheet.create({
    fab: { position: 'absolute', right: 14, backgroundColor: colors.primary, borderRadius: 26, paddingHorizontal: 18, paddingVertical: 14, elevation: 6, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 4 } },
    fabText: { color: '#fff', fontWeight: '700', fontSize: 14 },
    sheet: { flex: 1, backgroundColor: colors.bg },
    head: { flexDirection: 'row', alignItems: 'center', padding: 14, backgroundColor: colors.card, borderBottomWidth: 1, borderColor: colors.border },
    title: { flex: 1, fontSize: 18, fontWeight: '700', color: colors.text },
    over: { fontSize: 11, fontWeight: '700', color: colors.muted, marginBottom: 6 },
    bubble: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 12, marginBottom: 12 },
    mine: { alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: colors.primary, color: '#fff', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10, marginBottom: 12, overflow: 'hidden' },
    text: { color: colors.text, fontSize: 14, lineHeight: 21 },
    record: { borderTopWidth: 1, borderColor: colors.border, paddingVertical: 8 },
    recordTitle: { fontWeight: '600', color: colors.text, fontSize: 14 },
    meta: { color: colors.muted, fontSize: 12, marginTop: 2 },
    checked: { alignSelf: 'flex-start', marginTop: 8, fontSize: 12, fontWeight: '600', color: '#166534', backgroundColor: '#DCFCE7', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
    chips: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6 },
    ask: { flexDirection: 'row', gap: 8, padding: 10, backgroundColor: colors.card, borderTopWidth: 1, borderColor: colors.border },
    input: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, fontSize: 15, color: colors.text },
});
