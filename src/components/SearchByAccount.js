import { useState } from 'react';
import { IconSearch } from './Icons';

export default function SearchByAccount({ onSearch }) {
  const [value, setValue] = useState('');
  const [type, setType] = useState('account');
  return (
    <div className="filter-inline">
      <select className="input" value={type} onChange={(e) => setType(e.target.value)} style={{ flex: '0 0 150px' }}>
        <option value="account">Account Number</option>
        <option value="name">Name</option>
        <option value="nationalId">National ID</option>
      </select>
      <input
        className="input"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && onSearch) onSearch({ type, value }); }}
        placeholder={type === 'account' ? 'Enter 10-digit account number' : type === 'name' ? 'Enter client name' : 'Enter national ID'}
        maxLength={type === 'account' ? 10 : 120}
      />
      <button
        className="btn btn-primary"
        type="button"
        onClick={() => onSearch && onSearch({ type, value })}
      >
        <IconSearch /><span>Search</span>
      </button>
    </div>
  );
}
