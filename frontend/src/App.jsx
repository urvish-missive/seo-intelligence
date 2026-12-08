// frontend/src/App.jsx
import React from 'react';
import { BrowserRouter } from 'react-router-dom';
import AppRouter from './router/AppRouter.jsx';
import { ConfirmProvider } from './components/common/ConfirmDialog.jsx';
import TableSorter from './components/common/TableSorter.jsx';

export default function App() {
  return (
    <BrowserRouter>
      <ConfirmProvider>
        <AppRouter />
        <TableSorter />
      </ConfirmProvider>
    </BrowserRouter>
  );
}
