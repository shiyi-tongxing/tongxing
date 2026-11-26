import React from 'react';
import { StyleSheet, View, TouchableOpacity, Text } from 'react-native';
import MapView, { Marker, Circle, PROVIDER_DEFAULT } from 'react-native-maps';
import { Ionicons } from '@expo/vector-icons';
import { theme } from '@/theme';
import type { PartnerSnapshot } from '@/lib/types';

interface Props {
  snapshot: PartnerSnapshot | null;
}

export function PartnerMap({ snapshot }: Props) {
  const mapRef = React.useRef<MapView>(null);
  const latitude = snapshot?.latitude ?? 31.2304;
  const longitude = snapshot?.longitude ?? 121.4737;

  const locate = () => {
    mapRef.current?.animateToRegion(
      { latitude, longitude, latitudeDelta: 0.015, longitudeDelta: 0.015 },
      600,
    );
  };

  return (
    <View style={styles.wrap}>
      <MapView
        ref={mapRef}
        provider={PROVIDER_DEFAULT}
        style={StyleSheet.absoluteFill}
        initialRegion={{
          latitude,
          longitude,
          latitudeDelta: 0.015,
          longitudeDelta: 0.015,
        }}
        showsUserLocation
        showsMyLocationButton={false}
        mapType="standard"
      >
        {snapshot && (
          <>
            <Circle
              center={{ latitude: snapshot.latitude, longitude: snapshot.longitude }}
              radius={120}
              strokeColor="rgba(255,92,138,0.35)"
              fillColor="rgba(255,92,138,0.12)"
              strokeWidth={1}
            />
            <Marker
              coordinate={{ latitude: snapshot.latitude, longitude: snapshot.longitude }}
              anchor={{ x: 0.5, y: 0.5 }}
            >
              <View style={styles.pin}>
                <Text style={styles.pinEmoji}>{snapshot.avatarEmoji}</Text>
              </View>
            </Marker>
          </>
        )}
      </MapView>

      <TouchableOpacity style={styles.locateBtn} onPress={locate} activeOpacity={0.85}>
        <Ionicons name="locate" size={20} color={theme.colors.primary} />
      </TouchableOpacity>

      {snapshot?.isLive && (
        <View style={styles.liveBadge}>
          <View style={styles.liveDot} />
          <Text style={styles.liveText}>实时共享中</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    height: 300,
    borderRadius: theme.radius.lg,
    overflow: 'hidden',
    backgroundColor: theme.colors.primarySoft,
    marginHorizontal: 16,
  },
  pin: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: theme.colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: theme.colors.primary,
    shadowColor: theme.colors.primary,
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 6,
  },
  pinEmoji: { fontSize: 22 },
  locateBtn: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: theme.colors.white,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 4,
  },
  liveBadge: {
    position: 'absolute',
    left: 12,
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.92)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: theme.colors.green,
    marginRight: 6,
  },
  liveText: { fontSize: theme.font.xs, color: theme.colors.text, fontWeight: '600' },
});
