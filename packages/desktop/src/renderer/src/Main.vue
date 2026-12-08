<script setup lang="ts">
import en from 'element-plus/es/locale/lang/en'
</script>

<template>
  <div id="app">
    <!-- This router-view will render either App component (/editor) or Preference component (/preference) -->
    <el-config-provider :locale="en">
      <router-view />
    </el-config-provider>
  </div>
</template>
