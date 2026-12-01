import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, RefreshControl, ActivityIndicator } from 'react-native';
import api, { API_PATHS } from '../api';
import TaskRow from '../TaskRow';
import { Empty, Loading, ErrorNote } from '../ui';
import { colors } from '../theme';

const PAGE = 15;

// One person's open tasks, opened from the People list on Home (admin / head).
const PersonTasksScreen = ({ route, navigation }) => {
    const { id, name } = route.params;
    const [tasks, setTasks] = useState(null);
    const [page, setPage] = useState(1);
    const [pages, setPages] = useState(1);
    const [refreshing, setRefreshing] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState('');
    const ticket = useRef(0);

    useEffect(() => { navigation.setOptions({ title: name }); }, [navigation, name]);

    const fetchTasks = useCallback(async (wanted, replace) => {
        const mine = ++ticket.current;
        try {
            setError('');
            const { data } = await api.get(API_PATHS.TASKS, {
                params: { assignee: id, open: 'true', sortBy: 'dueDate', sortOrder: 'asc', page: wanted, limit: PAGE },
            });
            if (mine !== ticket.current) return;
            setTasks((prev) => (replace || !prev ? data.tasks : [...prev, ...data.tasks]));
            setPage(data.pagination.page);
            setPages(data.pagination.pages);
        } catch (e) {
            if (mine === ticket.current) { setError(e.response?.data?.message || 'Could not load the tasks.'); setTasks((prev) => prev || []); }
        } finally {
            if (mine === ticket.current) { setRefreshing(false); setLoadingMore(false); }
        }
    }, [id]);

    useEffect(() => navigation.addListener('focus', () => { fetchTasks(1, true); }), [navigation, fetchTasks]);
    useEffect(() => { fetchTasks(1, true); }, [fetchTasks]);

    if (!tasks) return <Loading />;

    return (
        <FlatList
            style={{ backgroundColor: colors.bg }}
            contentContainerStyle={{ padding: 16, paddingBottom: 32 }}
            data={tasks}
            keyExtractor={(t) => t._id}
            ListHeaderComponent={<ErrorNote text={error} />}
            renderItem={({ item }) => <TaskRow task={item} onPress={() => navigation.navigate('TaskDetail', { id: item._id, title: item.title })} />}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchTasks(1, true); }} />}
            onEndReached={() => { if (!loadingMore && page < pages) { setLoadingMore(true); fetchTasks(page + 1, false); } }}
            onEndReachedThreshold={0.4}
            ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.primary} style={{ margin: 12 }} /> : null}
            ListEmptyComponent={error ? null : <Empty text="No open tasks." />}
        />
    );
};

export default PersonTasksScreen;
