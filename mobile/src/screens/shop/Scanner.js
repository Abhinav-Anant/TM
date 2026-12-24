import React, { useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Field, Button } from '../../ui';
import { tagFromScan } from '../../lib/shop';

/** Reads a tag with the camera, or takes it typed. `onTag` gets each tag once. */
const Scanner = ({ onTag }) => {
    const [permission, ask] = useCameraPermissions();
    const [camera, setCamera] = useState(false);
    const [typed, setTyped] = useState('');
    const last = useRef({ tag: '', at: 0 });

    const report = (raw) => {
        const tag = tagFromScan(raw);
        // The camera sees the same tag many times a second.
        if (!tag || (last.current.tag === tag && Date.now() - last.current.at < 2500)) return;
        last.current = { tag, at: Date.now() };
        onTag(tag);
    };
    const open = async () => {
        if (!permission?.granted && !(await ask()).granted) return;
        setCamera(true);
    };

    return (
        <View>
            {camera
                ? <CameraView style={styles.camera} barcodeScannerSettings={{ barcodeTypes: ['code128', 'qr'] }} onBarcodeScanned={({ data }) => report(data)} />
                : null}
            <Button title={camera ? 'Close camera' : 'Scan a tag'} kind="secondary" onPress={camera ? () => setCamera(false) : open} />
            <View style={styles.row}>
                <Field style={{ flex: 1, marginBottom: 0 }} placeholder="or type the tag" autoCapitalize="characters" value={typed} onChangeText={setTyped}
                    onSubmitEditing={() => { last.current = { tag: '', at: 0 }; report(typed); setTyped(''); }} />
                <Button title="Add" style={{ marginLeft: 8 }} disabled={!typed.trim()} onPress={() => { last.current = { tag: '', at: 0 }; report(typed); setTyped(''); }} />
            </View>
        </View>
    );
};

const styles = StyleSheet.create({
    camera: { height: 220, borderRadius: 12, overflow: 'hidden', marginBottom: 8 },
    row: { flexDirection: 'row', alignItems: 'center', marginTop: 10, marginBottom: 14 },
});

export default Scanner;
