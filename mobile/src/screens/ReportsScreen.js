import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import api, { API_PATHS, downloadAndShare } from '../api';
import { ChipRow, Button, Empty, Loading, ErrorNote, notify } from '../ui';
import { colors } from '../theme';
import { REPORT_KINDS, RANGE_PRESETS, reportRange, cellText, reportFileName } from '../lib/logic';

const toOptions = (pairs) => pairs.map(([value, label]) => ({ value, label }));

// Same four reports as the web Reports page; admin sees everything, a head their department (server-scoped).
const ReportsScreen = () => {
    const [kind, setKind] = useState('tasks');
    const [preset, setPreset] = useState('30');
    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [exporting, setExporting] = useState('');

    const range = reportRange(preset);
    const params = { ...range, tzOffset: new Date().getTimezoneOffset() };

    useEffect(() => {
        let live = true;
        setLoading(true);
        setError('');
        api.get(API_PATHS.REPORT(kind), { params })
            .then(({ data }) => { if (live) setReport(data); })
            .catch((err) => {
                if (!live) return;
                setReport(null);
                setError(err.response?.data?.message || 'Could not build this report.');
            })
            .finally(() => { if (live) setLoading(false); });
        return () => { live = false; };
    }, [kind, range.from, range.to]); // eslint-disable-line react-hooks/exhaustive-deps

    const exportAs = async (format) => {
        setExporting(format);
        try {
            await downloadAndShare(API_PATHS.REPORT(kind), { ...params, format }, reportFileName(kind, format, range));
        } catch (err) {
            notify('Export failed', err.message);
        } finally {
            setExporting('');
        }
    };

    const columns = report?.columns || [];
    const rows = report?.rows || [];
    const width = (c) => (c.width || 12) * 8;
    const canExport = !loading && !!report && !exporting;

    return (
        <ScrollView style={styles.container} contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
            <ChipRow options={toOptions(REPORT_KINDS)} value={kind} onChange={setKind} />
            {kind !== 'projects' && (
                <ChipRow options={toOptions(RANGE_PRESETS)} value={preset} onChange={setPreset} style={{ marginTop: 8 }} />
            )}
            <Text style={styles.range}>{kind === 'projects' ? 'As of today' : `${range.from} to ${range.to}`}</Text>

            <View style={styles.actions}>
                <Button title="CSV" kind="secondary" style={{ flex: 1 }} busy={exporting === 'csv'} disabled={!canExport} onPress={() => exportAs('csv')} />
                <Button title="Excel" kind="secondary" style={{ flex: 1 }} busy={exporting === 'xlsx'} disabled={!canExport} onPress={() => exportAs('xlsx')} />
            </View>

            <ErrorNote text={error} />
            {loading ? <Loading /> : report && (rows.length === 0 ? <Empty text="Nothing in this range." /> : (
                <ScrollView horizontal style={styles.table}>
                    <View>
                        <View style={[styles.row, styles.head]}>
                            {columns.map((c) => <Text key={c.key} style={[styles.cell, styles.bold, { width: width(c) }]}>{c.header}</Text>)}
                        </View>
                        {rows.map((r, i) => (
                            <View key={i} style={styles.row}>
                                {columns.map((c) => <Text key={c.key} style={[styles.cell, { width: width(c) }]}>{cellText(r[c.key])}</Text>)}
                            </View>
                        ))}
                        {report.totals && (
                            <View style={[styles.row, styles.head]}>
                                {columns.map((c) => <Text key={c.key} style={[styles.cell, styles.bold, { width: width(c) }]}>{report.totals[c.key] === undefined ? '' : cellText(report.totals[c.key])}</Text>)}
                            </View>
                        )}
                    </View>
                </ScrollView>
            ))}
        </ScrollView>
    );
};

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    range: { fontSize: 12, color: colors.muted, marginTop: 8 },
    actions: { flexDirection: 'row', gap: 10, marginVertical: 12 },
    table: { backgroundColor: colors.card, borderRadius: 12, borderWidth: 1, borderColor: colors.border },
    row: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: colors.border },
    head: { backgroundColor: '#F3F4F8' },
    cell: { paddingHorizontal: 10, paddingVertical: 9, fontSize: 13, color: colors.text },
    bold: { fontWeight: '700' },
});

export default ReportsScreen;
