import React from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { PartnerProvider } from '@/hooks/usePartner';
import ErrorBoundary from '@/components/ErrorBoundary';

export default function RootLayout() {
  return (
    <ErrorBoundary>
      <PartnerProvider>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: '#FFF8FA' },
            animation: 'slide_from_right',
          }}
        >
          <Stack.Screen name="index" />
          <Stack.Screen name="pair" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="stays" />
          <Stack.Screen name="trail" />
          <Stack.Screen name="moments" />
          <Stack.Screen name="geofences" />
          <Stack.Screen name="account" />
          <Stack.Screen name="keepalive" />
          <Stack.Screen name="anniversaries" />
          <Stack.Screen name="appUsage" />
        </Stack>
      </PartnerProvider>
    </ErrorBoundary>
  );
}
