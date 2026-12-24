import React, { useEffect, useState } from 'react';
import { ScrollView, Text, Image, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import api, { BASE_URL, TOKEN_KEY } from '../../api';
import { Card, ErrorNote } from '../../ui';
import { rupees, grams, tagFromScan } from '../../lib/shop';
import Scanner from './Scanner';
import { shopPath, message, styles } from './common';

/** Scan a tag to see what the piece is. */
const PieceScreen = () => {
    const [piece, setPiece] = useState(null);
    const [error, setError] = useState('');
    const [token, setToken] = useState('');
    useEffect(() => { AsyncStorage.getItem(TOKEN_KEY).then((t) => setToken(t || '')); }, []);

    const find = async (tag) => {
        try {
            const { data } = await api.get(shopPath('/items'), { params: { q: tag } });
            const found = data.items.find((i) => tagFromScan(i.tag) === tag);
            setPiece(found || null);
            setError(found ? '' : `No piece has the tag ${tag}`);
        } catch (e) { setError(message(e)); }
    };

    return (
        <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
            <Scanner onTag={find} />
            <ErrorNote text={error} />
            {piece && (
                <Card>
                    <Text style={styles.strong}>{piece.tag} · {piece.name}</Text>
                    <Text style={styles.body}>{piece.metal} {piece.purity} · net {grams(piece.netWt)} · gross {grams(piece.grossWt)}</Text>
                    <Text style={styles.body}>Making {piece.makingType === 'percent' ? `${piece.making}%` : rupees(piece.making)}{piece.stoneCharge ? ` · stones ${rupees(piece.stoneCharge)}` : ''}</Text>
                    <Text style={styles.muted}>{piece.status}{piece.huid ? ` · HUID ${piece.huid}` : ''}{piece.tray ? ` · tray ${piece.tray}` : ''}</Text>
                    <View style={styles.wrap}>
                        {(piece.photos || []).map((url) => <Image key={url} style={styles.photo} source={{ uri: `${BASE_URL}${url}`, headers: { Authorization: `Bearer ${token}` } }} />)}
                    </View>
                </Card>
            )}
        </ScrollView>
    );
};

export default PieceScreen;
