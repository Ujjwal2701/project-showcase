import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({root:'offline',base:'/',plugins:[react()],define:{__LOCAL_MODE__:'true'},build:{outDir:'../local-runtime/web',emptyOutDir:true}});
