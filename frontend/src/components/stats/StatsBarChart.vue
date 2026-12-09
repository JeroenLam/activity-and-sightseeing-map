<template>
  <Bar :data="data" :options="options" />
</template>

<script setup lang="ts">
/**
 * A Chart.js bar chart, in its own module so that Chart.js (~150 kB of
 * JavaScript) is a separate chunk: the statistics page loads it with a
 * dynamic import while it fetches the statistics, and renders its cards
 * and badges without waiting for Chart.js to download and evaluate.
 */
import type { ChartData, ChartOptions } from 'chart.js';
import {
  Chart as ChartJS,
  Title,
  Tooltip,
  Legend,
  BarElement,
  CategoryScale,
  LinearScale,
} from 'chart.js';
import { Bar } from 'vue-chartjs';

ChartJS.register(Title, Tooltip, Legend, BarElement, CategoryScale, LinearScale);

defineProps<{
  data: ChartData<'bar'>;
  options?: ChartOptions<'bar'>;
}>();
</script>
