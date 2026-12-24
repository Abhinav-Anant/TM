import React, { useState } from 'react';
import { ScrollView, Text } from 'react-native';
import api from '../../api';
import { Button, Card, Field, ErrorNote, Loading } from '../../ui';
import { useShop, shopPath, message, styles } from './common';

/** For management: the morning briefing and questions about the shop. */
const AssistantScreen = () => {
    const { data, error } = useShop('/ai/briefing');
    const [question, setQuestion] = useState('');
    const [answers, setAnswers] = useState([]);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState('');
    const ask = async () => {
        setBusy(true);
        try {
            const res = await api.post(shopPath('/ai/ask'), { question }, { timeout: 90000 });
            setAnswers((a) => [{ question, text: res.data.summary?.text || res.data.unavailable?.message }, ...a]);
            setQuestion(''); setProblem('');
        } catch (e) { setProblem(message(e)); }
        setBusy(false);
    };

    return (
        <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
            <ErrorNote text={error || problem} />
            {!data && !error ? <Loading /> : data && <Card><Text style={styles.strong}>This morning</Text><Text style={styles.body}>{data.summary?.text || data.unavailable?.message}</Text></Card>}
            <Field label="Ask about sales, stock, jobs or customers" maxLength={300} value={question} onChangeText={setQuestion} />
            <Button title="Ask" onPress={ask} busy={busy} disabled={!question.trim()} style={{ marginBottom: 12 }} />
            {answers.map((a, i) => <Card key={answers.length - i}><Text style={styles.strong}>{a.question}</Text><Text style={styles.body}>{a.text}</Text></Card>)}
        </ScrollView>
    );
};

export default AssistantScreen;
