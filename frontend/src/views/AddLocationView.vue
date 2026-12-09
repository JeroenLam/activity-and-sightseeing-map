<template>
  <div class="page-container">
    <LocationForm />
  </div>
</template>

<script setup lang="ts">
import { onMounted } from 'vue';
import { useSettingsStore } from '@/stores/settings';
import { useTypesStore } from '@/stores/types';
import LocationForm from '@/components/locations/LocationForm.vue';

const typesStore = useTypesStore();
const settingsStore = useSettingsStore();
onMounted(() => {
  void Promise.all([typesStore.fetchTypes(), settingsStore.fetchSettings()]);
});
</script>

<style scoped>
.page-container {
  max-width: 1200px;
  margin: 0 auto;
  padding: 1.5rem;
}

/* Mobile interface (see stores/uiMode.ts): <html data-ui="mobile">. */
[data-ui="mobile"] .page-container { padding: 1rem; }
</style>
